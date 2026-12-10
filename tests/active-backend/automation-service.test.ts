import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => {
  return {
    mockWhere: vi.fn((...args: unknown[]) => args),
    mockServerTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
    mockOrderRepository: { getByDate: vi.fn(), list: vi.fn() },
    mockSubscriptionRepository: { list: vi.fn(), update: vi.fn() },
    mockAnalyticsRepository: { create: vi.fn(), list: vi.fn(), delete: vi.fn() },
    mockOrderGenerationRunRepository: { list: vi.fn(), delete: vi.fn() },
    mockUserRepository: { list: vi.fn(), getById: vi.fn() },
    mockNotifySubscriptionExpired: vi.fn(),
    mockNotifySubscriptionRenewalReminder: vi.fn(),
    mockOrderService: { restoreOrdersForUnskipDay: vi.fn() },
    mockPaymentRepository: { list: vi.fn() }
  };
});

const {
  mockWhere,
  mockServerTimestamp,
  mockOrderRepository,
  mockSubscriptionRepository,
  mockAnalyticsRepository,
  mockOrderGenerationRunRepository,
  mockUserRepository,
  mockNotifySubscriptionExpired,
  mockNotifySubscriptionRenewalReminder,
  mockOrderService,
  mockPaymentRepository
} = mocks;

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    where: mocks.mockWhere,
    serverTimestamp: mocks.mockServerTimestamp,
    getDocs: vi.fn(async (q) => {
      // Return a basic mock snapshot for any getDocs call
      return {
        docs: [
          {
            id: 'doc1',
            data: () => ({ customerId: 'c1', subscriptionId: 's1', date: '2026-09-04', mealTypes: ['breakfast'] }),
            ref: { id: 'ref1', parent: { parent: { id: 'doc1' } } }
          }
        ]
      };
    }),
    collection: vi.fn(),
    collectionGroup: vi.fn(),
    doc: vi.fn(() => ({ id: 'doc-id' })),
    query: vi.fn(),
    updateDoc: vi.fn(),
    writeBatch: vi.fn(() => ({ update: vi.fn(), commit: vi.fn().mockResolvedValue(undefined) })),
    runTransaction: vi.fn(async (_, cb) => cb({
      get: vi.fn().mockResolvedValue({ exists: () => true, data: () => ({ status: 'active' }) }),
      update: vi.fn()
    })),
    Timestamp: {
      fromDate: vi.fn((d) => ({ toDate: () => d, seconds: Math.floor(d.getTime() / 1000) }))
    }
  };
});

vi.mock('firebase/storage', () => ({
  ref: vi.fn(),
  uploadBytes: vi.fn()
}));

vi.mock('@/shared/utils/xlsxWriter', () => {
  class SimpleWorkbook {
    addWorksheet() {
      return {
        columns: [],
        addRow: vi.fn()
      };
    }
    xlsx = {
      writeBuffer: vi.fn().mockResolvedValue(new ArrayBuffer(8))
    };
  }
  return { SimpleWorkbook };
});

vi.mock('@/shared/lib/firebase', () => ({ 
  db: { name: 'test-db' },
  storage: { name: 'test-storage' }
}));
vi.mock('@/shared/services/firestore/orderRepository', () => ({ orderRepository: mocks.mockOrderRepository }));
vi.mock('@/shared/services/firestore/subscriptionRepository', () => ({ subscriptionRepository: mocks.mockSubscriptionRepository }));
vi.mock('@/shared/services/firestore/analyticsRepository', () => ({
  analyticsRepository: mocks.mockAnalyticsRepository,
  orderGenerationRunRepository: mocks.mockOrderGenerationRunRepository,
}));
vi.mock('@/shared/services/firestore/userRepository', () => ({ userRepository: mocks.mockUserRepository }));
vi.mock('@/shared/services/firestore/paymentRepository', () => ({ paymentRepository: mocks.mockPaymentRepository }));
vi.mock('@/shared/services/firestore/notificationService', () => ({
  notifySubscriptionExpired: mocks.mockNotifySubscriptionExpired,
  notifySubscriptionRenewalReminder: mocks.mockNotifySubscriptionRenewalReminder,
}));
vi.mock('@/shared/services/business/orderService', () => ({
  orderService: mocks.mockOrderService,
}));
vi.mock('@/shared/services/firestore/BaseRepository', () => ({
  BaseRepository: class BaseRepositoryMock {
    list = vi.fn().mockResolvedValue([{ id: 'audit1' }]);
    delete = vi.fn();
  },
  createConverter: vi.fn()
}));

import { automationService } from '@/shared/services/firestore/automationService';
import { updateDoc } from 'firebase/firestore';

beforeEach(() => {
  vi.clearAllMocks();
  mockNotifySubscriptionExpired.mockResolvedValue(undefined);
  mockNotifySubscriptionRenewalReminder.mockResolvedValue(undefined);
  mockOrderService.restoreOrdersForUnskipDay.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('active automation service', () => {
  it('creates an accurate daily operational summary', async () => {
    mockOrderRepository.getByDate.mockResolvedValue([
      { status: 'scheduled', mealType: 'breakfast' },
      { status: 'delivered', mealType: 'lunch', zoneId: 'zone1', deliveryPartnerId: 'partner1', createdAt: { toDate: () => new Date('2026-07-29T10:00:00Z') } },
      { status: 'failed_delivery', mealType: 'dinner', createdAt: { seconds: 1785312000 } },
      { status: 'cancelled', mealType: 'lunch' },
      { status: 'out_for_delivery', mealType: 'dinner' },
      { status: 'skipped', mealType: 'breakfast' }
    ]);
    mockSubscriptionRepository.list.mockResolvedValue([
      { customerId: 'customer-1', status: 'active', planTier: 'basic' }, 
      { customerId: 'customer-1', status: 'active', planTier: 'regular' }, 
      { customerId: 'customer-2', status: 'active', planTier: 'basic' },
    ]);
    mockPaymentRepository.list.mockResolvedValue([
      { amount: 100, status: 'verified', paymentMethod: 'cash' },
      { amount: 50, status: 'verified', paymentMethod: 'upi' },
      { amount: 20, status: 'pending' },
      { amount: 10, status: 'rejected' },
      { amount: 5, status: 'refunded' }
    ]);

    await expect(automationService.generateDailySummary('2026-07-29')).resolves.toMatchObject({
      id: 'summary_2026-07-29', activeCustomers: 2, activeSubscriptions: 3,
      breakfastCount: 1, lunchCount: 1, dinnerCount: 2,
      totalDeliveries: 6, completedDeliveries: 1, failedDeliveries: 1,
      totalRevenue: 150, verifiedRevenue: 150, pendingRevenue: 20
    });
    expect(mockAnalyticsRepository.create).toHaveBeenCalledWith(expect.objectContaining({ id: 'summary_2026-07-29' }), 'summary_2026-07-29');
  });

  it('sends the appropriate expiry and renewal notifications', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-29T12:00:00.000Z'));
    mockSubscriptionRepository.list.mockResolvedValue([
      { id: 'expired', customerId: 'customer-1', endDate: '2026-07-28' },
      { id: 'tomorrow', customerId: 'customer-2', endDate: '2026-07-30' },
      { id: 'in-three-days', customerId: 'customer-3', endDate: '2026-08-01' },
      { id: 'in-seven-days', customerId: 'customer-4', endDate: '2026-08-05' },
      { id: 'not-due', customerId: 'customer-5', endDate: '2026-08-06' },
    ]);

    await automationService.checkSubscriptionExpiry();
    await Promise.resolve();

    expect(mockNotifySubscriptionExpired).toHaveBeenCalledWith('customer-1', 'expired');
    expect(mockNotifySubscriptionRenewalReminder).toHaveBeenCalledWith('customer-2', 'tomorrow', 1, '2026-07-30');
    expect(mockNotifySubscriptionRenewalReminder).toHaveBeenCalledWith('customer-3', 'in-three-days', 3, '2026-08-01');
    expect(mockNotifySubscriptionRenewalReminder).toHaveBeenCalledWith('customer-4', 'in-seven-days', 7, '2026-08-05');
  });

  it('pauses, resumes, and clears expired pause schedules', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-29T12:00:00.000Z'));
    mockSubscriptionRepository.list
      .mockResolvedValueOnce([
        { id: 'pause-now', status: 'active', pauseStartDate: '2026-07-29', pauseEndDate: '2026-08-02' },
        { id: 'clear-stale-schedule', status: 'active', pauseStartDate: '2026-07-20', pauseEndDate: '2026-07-28' },
      ])
      .mockResolvedValueOnce([{ id: 'resume-now', status: 'paused', pauseEndDate: '2026-07-28' }]);

    await automationService.processScheduledPauses();

    expect(mockSubscriptionRepository.update).toHaveBeenCalledWith('pause-now', { status: 'paused' });
    expect(mockSubscriptionRepository.update).toHaveBeenCalledWith('clear-stale-schedule', { pauseStartDate: null, pauseEndDate: null });
    expect(mockSubscriptionRepository.update).toHaveBeenCalledWith('resume-now', {
      status: 'active', pauseStartDate: null, pauseEndDate: null,
    });
  });

  it('processes unskip requests', async () => {
    await automationService.processUnskipRequests();
    expect(mockOrderService.restoreOrdersForUnskipDay).toHaveBeenCalledWith('c1', 's1', '2026-09-04', ['breakfast'], true);
    expect(updateDoc).toHaveBeenCalled();
  });
  
  it('handles errors when processing unskip requests', async () => {
    mockOrderService.restoreOrdersForUnskipDay.mockRejectedValueOnce(new Error('error'));
    await automationService.processUnskipRequests();
    // Should not throw, should handle internally
    expect(mockOrderService.restoreOrdersForUnskipDay).toHaveBeenCalled();
  });

  it('exports database backup', async () => {
    const result = await automationService.exportDatabaseBackup();
    expect(result.timestamp).toBeDefined();
    expect(result.filename).toMatch(/^firestore_backup_.*\.json$/);
    expect(result.totalDocuments).toBeGreaterThanOrEqual(0);
    expect(result.jsonString).toBeDefined();
    expect(result.backupData).toBeDefined();
    expect(result.collections).toHaveProperty('users');
    expect(result.collections).toHaveProperty('orders');
    expect(result.collections).toHaveProperty('payments');
    expect(result.collections).toHaveProperty('settings');
  });

  it('throws descriptive error identifying the failed collection if any collection read fails', async () => {
    const { getDocs } = await import('firebase/firestore');
    vi.mocked(getDocs).mockRejectedValueOnce(new Error('Missing or insufficient permissions'));

    await expect(automationService.exportDatabaseBackup()).rejects.toThrow(
      /Failed to export collection "users": Missing or insufficient permissions/
    );
  });

  it('generates monthly excel', async () => {
    mockUserRepository.list.mockResolvedValue([{ id: 'u1', firstName: 'John', email: 'a@b.com' }]);
    mockOrderRepository.list.mockResolvedValue([{ id: 'o1', date: '2026-09-04' }]);
    mockSubscriptionRepository.list.mockResolvedValue([{ id: 's1' }]);
    mockPaymentRepository.list.mockResolvedValue([{ id: 'p1' }]);
    mockAnalyticsRepository.list.mockResolvedValue([{ id: 'a1', date: '2026-09-04' }]);

    const result = await automationService.generateMonthlyExcel();
    expect(result.timestamp).toBeDefined();
    expect(result.filename).toMatch(/^monthly_export_.*\.xlsx$/);
    expect(result.buffer).toBeDefined();
  });

  it('cleans up old logs', async () => {
    mockOrderGenerationRunRepository.list.mockResolvedValue([{ id: 'run1' }]);
    mockAnalyticsRepository.list.mockResolvedValue([{ id: 'analytics1' }]);
    // BaseRepo list mocked above

    await automationService.cleanupOldLogs(90);

    expect(mockOrderGenerationRunRepository.delete).toHaveBeenCalledWith('run1');
    expect(mockAnalyticsRepository.delete).toHaveBeenCalledWith('analytics1');
  });

  it('buildScreenshotFileName generates collision-free format: CUST-042_CustomerName_YYYY-MM-DD.jpg', () => {
    const payment = {
      id: 'pay-1',
      customerId: 'user-1',
      customerName: 'Ramesh Kumar',
      paymentDate: '2026-09-12',
    } as any;

    const userMap = new Map([
      ['user-1', { id: 'user-1', displayId: 'CUST-042', name: 'Ramesh Kumar' }],
    ]);

    const usedNames = new Set<string>();

    const filename1 = automationService.buildScreenshotFileName(payment, userMap, usedNames);
    expect(filename1).toBe('CUST-042_RameshKumar_2026-09-12.jpg');

    // Second payment on same date for same user - collision prevention
    const payment2 = {
      id: 'pay-2',
      customerId: 'user-1',
      customerName: 'Ramesh Kumar',
      paymentDate: '2026-09-12',
    } as any;
    const filename2 = automationService.buildScreenshotFileName(payment2, userMap, usedNames);
    expect(filename2).toBe('CUST-042_RameshKumar_2026-09-12_2.jpg');
  });

  it('exportPaymentScreenshots extracts valid base64 screenshots and resolves customer metadata', async () => {
    mockPaymentRepository.list.mockResolvedValueOnce([
      {
        id: 'p1',
        customerId: 'c1',
        customerName: 'Priya Sharma',
        paymentDate: '2026-09-10',
        screenshotUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP...',
      },
      {
        id: 'p2',
        customerId: 'c2',
        customerName: 'Cash Payer',
        paymentDate: '2026-09-10',
        screenshotUrl: null, // No screenshot
      },
    ]);

    mockUserRepository.getById.mockResolvedValueOnce({
      id: 'c1',
      displayId: 'CUST-015',
      name: 'Priya Sharma',
    });

    const result = await automationService.exportPaymentScreenshots({ days: 30 });
    expect(result.total).toBe(1);
    expect(result.files[0].filename).toBe('CUST-015_PriyaSharma_2026-09-10.jpg');
    expect(result.files[0].paymentId).toBe('p1');
    expect(result.files[0].buffer).toBeDefined();
  });

  it('exportPaymentScreenshotsZip bundles screenshots into a zip', async () => {
    mockPaymentRepository.list.mockResolvedValueOnce([
      {
        id: 'p1',
        customerId: 'c1',
        paymentDate: '2026-09-12',
        screenshotUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg...',
      },
    ]);
    mockUserRepository.getById.mockResolvedValueOnce({
      id: 'c1',
      displayId: 'CUST-001',
      name: 'John Doe',
    });

    const result = await automationService.exportPaymentScreenshotsZip({ specificDate: '2026-09-12' });
    expect(result.filename).toBe('mysuru_receipts_2026-09-12.zip');
    expect(result.count).toBe(1);
    expect(result.blob || result.buffer).toBeDefined();
  });

  it('pruneOldPaymentScreenshots only prunes verified or rejected payments and skips pending payments', async () => {
    mockPaymentRepository.list.mockResolvedValueOnce([
      {
        id: 'p-verified-old',
        status: 'verified',
        screenshotUrl: 'data:image/jpeg;base64,...',
      },
      {
        id: 'p-rejected-old',
        status: 'rejected',
        screenshotUrl: 'data:image/jpeg;base64,...',
      },
      {
        id: 'p-pending-old',
        status: 'pending',
        screenshotUrl: 'data:image/jpeg;base64,...', // Must NOT be pruned!
      },
      {
        id: 'p-already-pruned',
        status: 'verified',
        screenshotUrl: null, // Nothing to prune
      },
    ]);

    const result = await automationService.pruneOldPaymentScreenshots(90);
    expect(result.prunedCount).toBe(2);
  });
});
