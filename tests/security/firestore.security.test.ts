/**
 * Firestore Security Rules — Penetration Test Suite
 *
 * Tests the production firestore.rules using @firebase/rules-unit-testing
 * against the local Firestore Emulator. Attempts every meaningful attack
 * vector: IDOR, privilege escalation, cross-role access, field tampering,
 * status-machine bypasses, and unauthorized reads/writes.
 *
 * Run with:
 *   npx firebase emulators:start --only firestore --project demo-security-test
 *   npx vitest run --config vitest.int.config.ts tests/security/
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  collectionGroup,
  getDocs,
  writeBatch,
  runTransaction,
  serverTimestamp,
} from '@firebase/firestore';

const PROJECT_ID = 'demo-firestore';

const withEmulator = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

withEmulator('🔐 Firestore Security Rules — Full Penetration Suite', () => {
  let env: RulesTestEnvironment;

  // ─── Seed helpers ────────────────────────────────────────────────────────
  const ADMIN_UID = 'uid-admin';
  const CUSTOMER_A_UID = 'uid-customer-a';
  const CUSTOMER_B_UID = 'uid-customer-b';
  const KITCHEN_UID = 'uid-kitchen';
  const DELIVERY_UID = 'uid-delivery';
  const DELIVERY_B_UID = 'uid-delivery-b';
  const ACCOUNTS_UID = 'uid-accounts';

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(
          path.resolve(__dirname, '../../firestore.rules'),
          'utf8',
        ),


      },
    });
  });

  beforeEach(async () => {
    await env.clearFirestore();

    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await Promise.all([
        // Users
        setDoc(doc(db, 'users', ADMIN_UID),       { id: ADMIN_UID, role: 'admin',            email: 'admin@test.com',       isActive: true }),
        setDoc(doc(db, 'users', CUSTOMER_A_UID),  { id: CUSTOMER_A_UID, role: 'customer',    email: 'custA@test.com',       isActive: true }),
        setDoc(doc(db, 'users', CUSTOMER_B_UID),  { id: CUSTOMER_B_UID, role: 'customer',    email: 'custB@test.com',       isActive: true }),
        setDoc(doc(db, 'users', KITCHEN_UID),     { id: KITCHEN_UID, role: 'kitchen',        email: 'kitchen@test.com',     isActive: true, kitchenId: 'kitchen-1' }),
        setDoc(doc(db, 'users', DELIVERY_UID),    { id: DELIVERY_UID, role: 'delivery_partner', email: 'delivery@test.com', isActive: true }),
        setDoc(doc(db, 'users', DELIVERY_B_UID),  { id: DELIVERY_B_UID, role: 'delivery_partner', email: 'delB@test.com',  isActive: true }),
        setDoc(doc(db, 'users', ACCOUNTS_UID),    { id: ACCOUNTS_UID, role: 'accounts',      email: 'accounts@test.com',    isActive: true }),

        // Orders
        setDoc(doc(db, 'orders', 'order-a'), {
          customerId: CUSTOMER_A_UID, deliveryPartnerId: DELIVERY_UID, kitchenId: 'kitchen-1',
          status: 'scheduled', date: '2025-01-15', price: 150,
        }),
        setDoc(doc(db, 'orders', 'order-scheduled-dp'), {
          customerId: CUSTOMER_A_UID, deliveryPartnerId: DELIVERY_UID, kitchenId: 'kitchen-1',
          status: 'scheduled', date: '2025-01-15', price: 150,
        }),
        setDoc(doc(db, 'orders', 'order-packing'), {
          customerId: CUSTOMER_A_UID, deliveryPartnerId: DELIVERY_UID, kitchenId: 'kitchen-1',
          status: 'packing', date: '2025-01-15', price: 150,
        }),
        setDoc(doc(db, 'orders', 'order-ready'), {
          customerId: CUSTOMER_A_UID, deliveryPartnerId: DELIVERY_UID, kitchenId: 'kitchen-1',
          status: 'ready_for_pickup', date: '2025-01-15', price: 150,
        }),
        setDoc(doc(db, 'orders', 'order-b'), {
          customerId: CUSTOMER_B_UID, deliveryPartnerId: DELIVERY_B_UID, kitchenId: 'kitchen-1',
          status: 'scheduled', date: '2025-01-15', price: 150,
        }),

        // Subscriptions
        setDoc(doc(db, 'subscriptions', 'sub-a'), {
          customerId: CUSTOMER_A_UID, status: 'active',
          pricePerDaySnapshot: 150, creditBalance: 0, quantity: 1,
          updatedAt: new Date(),
        }),
        setDoc(doc(db, 'subscriptions', 'sub-b'), {
          customerId: CUSTOMER_B_UID, status: 'active',
          pricePerDaySnapshot: 150, creditBalance: 0,
        }),
        setDoc(doc(db, 'subscriptions', 'sub-pending'), {
          customerId: CUSTOMER_A_UID, status: 'pending_payment',
          depositAmount: 1000, updatedAt: new Date(),
        }),

        // Payments
        setDoc(doc(db, 'payments', 'pay-a'), {
          customerId: CUSTOMER_A_UID, status: 'pending', amount: 4500,
        }),
        setDoc(doc(db, 'payments', 'pay-b'), {
          customerId: CUSTOMER_B_UID, status: 'pending', amount: 4500,
        }),

        // Audit Logs
        setDoc(doc(db, 'auditLogs', 'log-1'), {
          actorId: ADMIN_UID, action: 'login', entityType: 'session', entityId: 'sess-1',
          actorRole: 'admin', timestamp: new Date(),
        }),

        // Notifications
        setDoc(doc(db, 'notifications', 'notif-a'), {
          recipientId: CUSTOMER_A_UID, type: 'order_update',
          inAppStatus: 'unread', status: 'unread', message: 'Order ready',
        }),
        setDoc(doc(db, 'notifications', 'notif-admin'), {
          recipientId: ADMIN_UID, type: 'payment_submitted',
          inAppStatus: 'unread', status: 'unread', message: 'Payment received',
        }),

        // Settings
        setDoc(doc(db, 'settings', 'global'), {
          cutoffTime: '10:00', maxOrdersPerDay: 100,
        }),

        // userPhones
        setDoc(doc(db, 'userPhones', '9876543210'), { uid: CUSTOMER_A_UID }),

        // Daily menus
        setDoc(doc(db, 'dailyMenus', 'menu-published'), {
          date: '2025-01-15', status: 'published', title: 'Published menu',
        }),
        setDoc(doc(db, 'dailyMenus', 'menu-draft'), {
          date: '2025-01-16', status: 'draft', title: 'Internal draft menu', kitchenId: 'kitchen-1',
        }),
      ]);
    });
  });

  afterAll(async () => env.cleanup());

  // =========================================================================
  // 1. UNAUTHENTICATED ACCESS
  // =========================================================================
  describe('1. Unauthenticated Access', () => {
    it('DENY: anonymous cannot read any order', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'orders', 'order-a')));
    });

    it('DENY: anonymous cannot read any user profile', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'users', CUSTOMER_A_UID)));
    });

    it('DENY: anonymous cannot read payments', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'payments', 'pay-a')));
    });

    it('DENY: anonymous cannot read subscriptions', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'subscriptions', 'sub-a')));
    });

    it('DENY: anonymous cannot read userPhones (phone enumeration)', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'userPhones', '9876543210')));
    });

    it('DENY: anonymous cannot read notifications', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'notifications', 'notif-a')));
    });

    it('DENY: anonymous cannot read settings', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'settings', 'global')));
    });

    it('ALLOW: anonymous can read mealPlans (public catalog)', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'mealPlans', 'plan-1'), { name: 'Premium', pricePerDay: 150 });
      });
      const db = env.unauthenticatedContext().firestore();
      await assertSucceeds(getDoc(doc(db, 'mealPlans', 'plan-1')));
    });

    it('ALLOW: anonymous can read published daily menus', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertSucceeds(getDoc(doc(db, 'dailyMenus', 'menu-published')));
    });

    it('DENY: anonymous cannot read draft daily menus', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'dailyMenus', 'menu-draft')));
    });

    it('ALLOW: kitchen staff can read draft daily menus', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'dailyMenus', 'menu-draft')));
    });
  });

  // =========================================================================
  // 2. IDOR — Cross-Customer Document Access
  // =========================================================================
  describe('2. IDOR — Customer A attempting to access Customer B data', () => {
    it('DENY: Customer A cannot read Customer B orders', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDoc(doc(db, 'orders', 'order-b')));
    });

    it('DENY: Customer A cannot read Customer B subscription', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDoc(doc(db, 'subscriptions', 'sub-b')));
    });

    it('DENY: Customer A cannot read Customer B payment', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDoc(doc(db, 'payments', 'pay-b')));
    });

    it('DENY: Customer A cannot read Customer B profile', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDoc(doc(db, 'users', CUSTOMER_B_UID)));
    });

    it('DENY: Customer A cannot update Customer B order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-b'), { status: 'cancelled' }));
    });

    it('DENY: Customer A cannot cancel Customer B order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-b'), { status: 'cancelled', updatedAt: new Date() }));
    });

    it('DENY: Customer A cannot change meal option on Customer B order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-b'), {
        selectedOptionId: 'lunch-opt-b',
        mealName: 'South Indian Meals',
        itemsLabel: 'Subscription - lunch (South Indian Meals)',
        updatedAt: new Date(),
      }));
    });

    it('DENY: Customer cannot change price when modifying meal option', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-a'), {
        selectedOptionId: 'lunch-opt-b',
        mealName: 'South Indian Meals',
        itemsLabel: 'Subscription - lunch (South Indian Meals)',
        price: 0,
        updatedAt: new Date(),
      }));
    });

    it('DENY: Customer cannot change status when modifying meal option', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-a'), {
        selectedOptionId: 'lunch-opt-b',
        mealName: 'South Indian Meals',
        itemsLabel: 'Subscription - lunch (South Indian Meals)',
        status: 'delivered',
        updatedAt: new Date(),
      }));
    });

    it('ALLOW: Customer A can read their own order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'orders', 'order-a')));
    });
  });

  // =========================================================================
  // 3. PRIVILEGE ESCALATION — Customers trying to be Admins
  // =========================================================================
  describe('3. Privilege Escalation', () => {
    it('DENY: Customer cannot change their own role to admin', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'users', CUSTOMER_A_UID), { role: 'admin' }));
    });

    it('DENY: Customer cannot change their own role to kitchen', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'users', CUSTOMER_A_UID), { role: 'kitchen' }));
    });

    it('DENY: Customer cannot create an admin user document', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'users', 'new-admin-uid'), {
        id: 'new-admin-uid', role: 'admin', email: 'hacker@test.com',
      }));
    });

    it('DENY: Customer cannot update another user\'s role', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'users', CUSTOMER_B_UID), { role: 'admin' }));
    });

    it('ALLOW: Admin can change a user\'s role', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'users', KITCHEN_UID), { role: 'kitchen' }));
    });

    it('DENY: Deactivated staff cannot reactivate themselves (isActive)', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'users', KITCHEN_UID), { isActive: false });
      });
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'users', KITCHEN_UID), { isActive: true }));
    });

    it('DENY: Kitchen staff cannot change their own kitchenId', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'users', KITCHEN_UID), { kitchenId: 'kitchen-2' }));
    });
  });

  // =========================================================================
  // 4. ORDER STATUS MACHINE BYPASS
  // =========================================================================
  describe('4. Order Status Machine Bypasses', () => {
    it('DENY: Kitchen cannot jump order to "delivered"', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-a'), {
        status: 'delivered', updatedAt: new Date(),
      }));
    });

    it('DENY: Kitchen cannot jump order from scheduled to "ready_for_pickup" (skipping packing/packed)', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-a'), {
        status: 'ready_for_pickup', updatedAt: new Date(),
      }));
    });

    it('ALLOW: Kitchen can move scheduled → packing', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'orders', 'order-a'), {
        status: 'packing', updatedAt: new Date(),
      }));
    });

    it('ALLOW: Kitchen can move packing → packed', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'orders', 'order-packing'), {
        status: 'packed', updatedAt: new Date(),
      }));
    });

    it('DENY: Kitchen cannot update price field', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-a'), {
        price: 0, updatedAt: new Date(),
      }));
    });

    it('DENY: Delivery partner cannot move order from scheduled → out_for_delivery (skip pickup)', async () => {
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-scheduled-dp'), {
        status: 'out_for_delivery', updatedAt: new Date(),
      }));
    });

    it('ALLOW: Delivery partner can move ready_for_pickup → picked_up', async () => {
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'picked_up', updatedAt: new Date(),
      }));
    });

    it('DENY: Delivery partner B cannot update Delivery partner A\'s order', async () => {
      const db = env.authenticatedContext(DELIVERY_B_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'picked_up', updatedAt: new Date(),
      }));
    });

    it('ALLOW: Delivery partner can write outForDeliveryAt during out_for_delivery transition', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'orders', 'order-ready'), { status: 'picked_up' });
      });
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'out_for_delivery', updatedAt: new Date(),
        outForDeliveryAt: serverTimestamp()
      }));
    });

    it('DENY: Delivery partner cannot set outForDeliveryAt to a past/future date', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'orders', 'order-ready'), { status: 'picked_up', outForDeliveryAt: null });
      });
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'out_for_delivery', updatedAt: new Date(),
        outForDeliveryAt: new Date(Date.now() - 100000)
      }));
    });

    it('DENY: Delivery partner cannot write SLA timestamps without correct status transition', async () => {
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      // Trying to write outForDeliveryAt while picking up
      await assertFails(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'picked_up', updatedAt: new Date(),
        outForDeliveryAt: serverTimestamp()
      }));
    });

    it('DENY: Customer cannot skip "scheduled" and cancel a packing order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-packing'), {
        status: 'cancelled', updatedAt: new Date(),
      }));
    });

    it('DENY: Customer cannot cancel an order in ready_for_pickup status', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'cancelled', updatedAt: new Date(),
      }));
    });

    it('DENY: Customer cannot cancel an order in picked_up status', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'orders', 'order-ready'), { status: 'picked_up' });
      });
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'cancelled', updatedAt: new Date(),
      }));
    });

    it('DENY: Customer cannot cancel an order in out_for_delivery status', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'orders', 'order-ready'), { status: 'out_for_delivery' });
      });
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'cancelled', updatedAt: new Date(),
      }));
    });
  });

  // =========================================================================
  // 5. SUBSCRIPTION STATUS MACHINE BYPASS
  // =========================================================================
  describe('5. Subscription Status Machine Bypass', () => {
    it('DENY: Customer cannot self-activate a subscription (skip payment)', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'subscriptions', 'sub-pending'), {
          customerId: CUSTOMER_A_UID, status: 'pending_payment',
          pricePerDaySnapshot: 150, creditBalance: 0,
        });
      });
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'subscriptions', 'sub-pending'), {
        status: 'active', updatedAt: new Date(),
      }));
    });

    it('DENY: Customer cannot modify subscription price', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'subscriptions', 'sub-a'), {
        pricePerDaySnapshot: 1, updatedAt: new Date(),
      }));
    });

    it('ALLOW: Customer can pause their own active subscription', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'subscriptions', 'sub-a'), {
        status: 'paused', updatedAt: new Date(),
      }));
    });

    it('DENY: Customer A cannot pause Customer B subscription', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'subscriptions', 'sub-b'), {
        status: 'paused', updatedAt: new Date(),
      }));
    });
  });

  // =========================================================================
  // 6. PAYMENT TAMPERING
  // =========================================================================
  describe('6. Payment Tampering', () => {
    it('DENY: Customer A cannot read Customer B payment', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDoc(doc(db, 'payments', 'pay-b')));
    });

    it('DENY: Customer cannot verify their own payment (status → verified)', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'payments', 'pay-a'), { status: 'verified' }));
    });

    it('DENY: Customer cannot change payment amount', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'payments', 'pay-a'), { amount: 1 }));
    });

    it('DENY: Kitchen cannot read any payment', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(getDoc(doc(db, 'payments', 'pay-a')));
    });

    it('DENY: Delivery partner cannot read any payment', async () => {
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertFails(getDoc(doc(db, 'payments', 'pay-a')));
    });

    it('ALLOW: Accounts can read payments', async () => {
      const db = env.authenticatedContext(ACCOUNTS_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'payments', 'pay-a')));
    });

    it('DENY: Accounts cannot update payment status (read-only)', async () => {
      const db = env.authenticatedContext(ACCOUNTS_UID).firestore();
      await assertFails(updateDoc(doc(db, 'payments', 'pay-a'), { status: 'verified' }));
    });

    it('ALLOW: Admin can verify payment', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'payments', 'pay-a'), { status: 'verified' }));
    });

    it('DENY: Customer cannot create a payment with status "verified"', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(addDoc(collection(db, 'payments'), {
        customerId: CUSTOMER_A_UID, status: 'verified', amount: 4500,
      }));
    });

    it('ALLOW: Customer can create a payment with status "pending"', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(addDoc(collection(db, 'payments'), {
        subscriptionId: 'sub-a',
        customerId: CUSTOMER_A_UID,
        customerName: 'Cust A',
        amount: 4500,
        currency: 'INR',
        paymentMethod: 'UPI',
        referenceNumber: '123',
        paymentDate: '2025-01-01',
        screenshotUrl: null,
        billingMonth: '2025-01',
        status: 'pending',
        verificationDate: null,
        verifiedBy: null,
        verificationNotes: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }));
    });
  });

  // =========================================================================
  // 7. SETTINGS — Role-restricted access
  // =========================================================================
  describe('7. Settings Access Control', () => {
    it('ALLOW: Customer can read settings', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'settings', 'global')));
    });

    it('ALLOW: Admin can read settings', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'settings', 'global')));
    });

    it('ALLOW: Kitchen can read settings', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'settings', 'global')));
    });

    it('DENY: Kitchen cannot write settings', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'settings', 'global'), { cutoffTime: '12:00' }));
    });

    it('DENY: Delivery partner cannot write settings', async () => {
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertFails(updateDoc(doc(db, 'settings', 'global'), { cutoffTime: '12:00' }));
    });
  });

  // =========================================================================
  // 8. AUDIT LOG IMMUTABILITY + FIELD INJECTION
  // =========================================================================
  describe('8. Audit Log Security', () => {
    it('DENY: Anyone cannot update an audit log', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'auditLogs', 'log-1'), { action: 'tampered' }));
    });

    it('DENY: Anyone cannot delete an audit log', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(deleteDoc(doc(db, 'auditLogs', 'log-1')));
    });

    it('DENY: Customer cannot inject arbitrary fields into audit log', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(addDoc(collection(db, 'auditLogs'), {
        performedBy: CUSTOMER_A_UID,
        performedByRole: 'customer',
        action: 'admin_override',
        entityType: 'subscription',
        entityId: 'sub-a',
        timestamp: new Date(),
        maliciousField: 'injected_payload', // extra disallowed field
      }));
    });

    it('DENY: Customer cannot create audit log for another user', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(addDoc(collection(db, 'auditLogs'), {
        performedBy: ADMIN_UID, // spoofing admin UID
        performedByRole: 'admin',
        action: 'delete_user',
        entityType: 'user',
        entityId: CUSTOMER_B_UID,
        timestamp: new Date(),
      }));
    });

    it('ALLOW: Customer can create valid audit log for their own actions', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(addDoc(collection(db, 'auditLogs'), {
        performedBy: CUSTOMER_A_UID,
        performedByRole: 'customer',
        action: 'subscription_paused',
        entityType: 'subscription',
        entityId: 'sub-a',
        timestamp: new Date(),
      }));
    });

    it('ALLOW: Accounts can create credit_adjusted audit log with userId entityId without subscription lookup', async () => {
      const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();
      await assertSucceeds(addDoc(collection(accountsDb, 'auditLogs'), {
        performedBy: ACCOUNTS_UID,
        performedByRole: 'accounts',
        action: 'credit_adjusted',
        entityType: 'user',
        entityId: CUSTOMER_A_UID,
        timestamp: new Date(),
        details: { delta: 100 },
      }));
    });

    it('DENY: Customer cannot spoof performedByRole', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(addDoc(collection(db, 'auditLogs'), {
        performedBy: CUSTOMER_A_UID,
        performedByRole: 'admin',
        action: 'some_action',
        entityType: 'user',
        entityId: CUSTOMER_B_UID,
        timestamp: new Date(),
      }));
    });
  });

  // =========================================================================
  // 9. NOTIFICATION TAMPERING
  // =========================================================================
  describe('9. Notification Security', () => {
    it('DENY: Customer A cannot read Customer B notification', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDoc(doc(db, 'notifications', 'notif-admin')));
    });

    it('DENY: Customer cannot change notification type or message', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'notifications', 'notif-a'), {
        message: 'Hacked!', type: 'admin_alert',
      }));
    });

    it('ALLOW: Recipient can mark notification as read', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'notifications', 'notif-a'), {
        inAppStatus: 'read', status: 'read', readAt: new Date(), updatedAt: new Date(),
      }));
    });
  });

  // =========================================================================
  // 10. DELIVERY PARTNER — Cross-driver IDOR
  // =========================================================================
  describe('10. Delivery Partner Cross-Driver IDOR', () => {
    it('DENY: Delivery B cannot read Delivery A assigned order', async () => {
      const db = env.authenticatedContext(DELIVERY_B_UID).firestore();
      await assertFails(getDoc(doc(db, 'orders', 'order-a')));
    });

    it('DENY: Delivery B cannot update Delivery A order status', async () => {
      const db = env.authenticatedContext(DELIVERY_B_UID).firestore();
      await assertFails(updateDoc(doc(db, 'orders', 'order-ready'), {
        status: 'picked_up', updatedAt: new Date(),
      }));
    });
  });

  // =========================================================================
  // 11. DOCUMENT DELETION — Deletion restrictions
  // =========================================================================
  describe('11. Document Deletion Restrictions', () => {
    it('DENY: Customer cannot delete their own order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(deleteDoc(doc(db, 'orders', 'order-a')));
    });

    it('DENY: Admin cannot delete an order', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(deleteDoc(doc(db, 'orders', 'order-a')));
    });

    it('DENY: Admin cannot delete a subscription', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(deleteDoc(doc(db, 'subscriptions', 'sub-a')));
    });

    it('DENY: Admin cannot delete a user', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(deleteDoc(doc(db, 'users', CUSTOMER_A_UID)));
    });
  });

  // =========================================================================
  // 12. HR MODULE — Cross-staff IDOR
  // =========================================================================
  describe('12. HR Module — Cross-Staff IDOR', () => {
    it('DENY: Kitchen staff cannot create attendance record for another staff', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(addDoc(collection(db, 'attendance'), {
        staffId: DELIVERY_UID, // different staff
        date: '2025-01-15',
        checkIn: '09:00',
      }));
    });

    it('ALLOW: Kitchen staff can create attendance record for themselves', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertSucceeds(addDoc(collection(db, 'attendance'), {
        staffId: KITCHEN_UID,
        date: '2025-01-15',
        checkIn: '09:00',
      }));
    });
  });

  // =========================================================================
  // 13. SUBSCRIPTION ORDER CREATION BOUNDARY
  // =========================================================================
  describe('13. Subscription Order Creation Boundary', () => {
    it('DENY: Customer cannot create a subscription order (must use unskipRequests)', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(addDoc(collection(db, 'orders'), {
        customerId: CUSTOMER_A_UID,
        subscriptionId: 'sub-a',
        source: 'subscription',
        status: 'scheduled',
        date: '2025-05-05',
        mealType: 'lunch',
        price: 0,
      }));
    });

    it('DENY: Customer cannot forge another customer subscription order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'ord_sub-b_2025-05-05_lunch'), {
        customerId: CUSTOMER_B_UID,
        subscriptionId: 'sub-b',
        source: 'subscription',
        status: 'scheduled',
        date: '2025-05-05',
        mealType: 'lunch',
        price: 0,
      }));
    });

    it('DENY: Customer cannot use a fake subscription ID', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'ord_fake_2025-05-05_lunch'), {
        customerId: CUSTOMER_A_UID,
        subscriptionId: 'fake',
        source: 'subscription',
        status: 'scheduled',
        date: '2025-05-05',
        mealType: 'lunch',
        price: 0,
      }));
    });

    it('ALLOW: Customer can create an unskipRequest', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'unskipRequests', 'req-1'), {
        customerId: CUSTOMER_A_UID,
        subscriptionId: 'sub-a',
        date: '2099-12-31',
        mealTypes: ['lunch'],
        status: 'pending',
        createdAt: new Date(),
      }));
    });
  });

  // =========================================================================
  // 14. ONE-TIME ORDER SECURITY (FINDING 1)
  // =========================================================================
  describe('14. One-Time Order Creation Security', () => {
    const validOneTimeOrder = {
      id: 'trial-1',
      displayId: 'ORD-ABC',
      source: 'one_time',
      customerId: CUSTOMER_A_UID,
      customerName: 'Cust A',
      customerCode: 'C-A',
      customerPhone: '987',
      address: 'Test Addr',
      subscriptionId: null,
      planId: 'basic-plan',
      planTier: 'basic',
      mealType: 'lunch',
      date: '2099-05-05',
      itemsLabel: 'Trial',
      selectedOptionId: null,
      price: 150,
      currency: 'INR',
      status: 'scheduled',
      deliveryAddressId: 'addr1',
      zoneId: 'zone-test',
      kitchenId: 'kitchen-test',
      deliveryPartnerId: null,
      deliveryWindow: null,
      paymentId: null,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    it('DENY: Customer cannot create a zero-price scheduled one-time order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-zero'), {
        ...validOneTimeOrder,
        price: 0
      }));
    });

    it('DENY: Customer cannot create a negative-price order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-neg'), {
        ...validOneTimeOrder,
        price: -100
      }));
    });

    it('DENY: Customer cannot self-assign deliveryPartnerId', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-del'), {
        ...validOneTimeOrder,
        deliveryPartnerId: 'partner-1'
      }));
    });

    it('DENY: Customer cannot forge another customer order', async () => {
      const db = env.authenticatedContext(CUSTOMER_B_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-forge'), {
        ...validOneTimeOrder, // has customerId: CUSTOMER_A_UID
      }));
    });

    it('DENY: Customer cannot inject unauthorized operational fields', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-extra'), {
        ...validOneTimeOrder,
        kitchenStatus: 'ready' // not in allowlist
      }));
    });

    it('DENY: Customer cannot submit a missing or null zoneId', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-no-zone'), {
        ...validOneTimeOrder,
        zoneId: null
      }));
    });

    it('DENY: Customer cannot submit a missing or null kitchenId', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-no-kitchen'), {
        ...validOneTimeOrder,
        kitchenId: null
      }));
    });

    it('DENY: Customer cannot forge mismatched zoneId and kitchenId', async () => {
      const adminDb = env.authenticatedContext(ADMIN_UID).firestore();
      // Setup zone with kitchen-test
      await setDoc(doc(adminDb, 'deliveryZones', 'zone-test'), { kitchenId: 'kitchen-test' });

      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-mismatch'), {
        ...validOneTimeOrder,
        kitchenId: 'some-other-kitchen'
      }));
    });

    it('DENY: Customer cannot submit a nonexistent zoneId', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'orders', 'trial-bad-zone'), {
        ...validOneTimeOrder,
        zoneId: 'does-not-exist'
      }));
    });

    it('DENY: Customer cannot create a one-time order for yesterday (cutoff passed)', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      const yesterdayStr = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      await assertFails(setDoc(doc(db, 'orders', 'trial-yesterday'), {
        ...validOneTimeOrder,
        date: yesterdayStr
      }));
    });

    it('DENY: Customer cannot create a one-time breakfast order after the breakfast cutoff', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // Using today's date because the breakfast cutoff for today (5:00 AM) has already passed,
      // but it's not a "past" date in the same way yesterday is.
      const todayStr = new Date().toISOString().split('T')[0];
      await assertFails(setDoc(doc(db, 'orders', 'trial-today-bfast'), {
        ...validOneTimeOrder,
        date: todayStr,
        mealType: 'breakfast'
      }));
    });

    it('ALLOW: Admin can create a one-time order for yesterday (bypasses cutoff restrictions)', async () => {
      const adminDb = env.authenticatedContext(ADMIN_UID).firestore();
      const yesterdayStr = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      await assertSucceeds(setDoc(doc(adminDb, 'orders', 'trial-admin-bypass'), {
        ...validOneTimeOrder,
        date: yesterdayStr
      }));
    });

    it('ALLOW: Legitimate existing one-time/trial flow succeeds (future date before cutoff)', async () => {
      // Seed the meal plan, zone, and customer's delivery address
      const adminDb = env.authenticatedContext(ADMIN_UID).firestore();
      await setDoc(doc(adminDb, 'mealPlans', 'basic-plan'), { pricePerDay: 150, pricingMatrix: { lunch: 150 } });
      await setDoc(doc(adminDb, 'deliveryZones', 'zone-test'), { kitchenId: 'kitchen-test' });
      await setDoc(doc(adminDb, 'users', CUSTOMER_A_UID, 'addresses', 'addr1'), { id: 'addr1', line1: 'Test Addr' });

      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // Atomic batch creating order + trialClaims/{uid} enforces one-time trial policy
      const batch = writeBatch(db);
      batch.set(doc(db, 'orders', 'trial-valid'), { ...validOneTimeOrder, id: 'trial-valid' });
      batch.set(doc(db, 'trialClaims', CUSTOMER_A_UID), { customerId: CUSTOMER_A_UID, orderId: 'trial-valid' });
      await assertSucceeds(batch.commit());

      // Second trial claim by the same customer must be rejected
      const batch2 = writeBatch(db);
      batch2.set(doc(db, 'orders', 'trial-valid-2'), { ...validOneTimeOrder, id: 'trial-valid-2' });
      batch2.set(doc(db, 'trialClaims', CUSTOMER_A_UID), { customerId: CUSTOMER_A_UID, orderId: 'trial-valid-2' });
      await assertFails(batch2.commit());
    });
  });

  // =========================================================================
  // 15. PAYMENT CREATION SECURITY (FINDING 4)
  // =========================================================================
  describe('15. Payment Creation Security', () => {
    const validPayment = {
      subscriptionId: 'sub-a',
      customerId: CUSTOMER_A_UID,
      customerName: 'Cust A',
      amount: 4500,
      currency: 'INR',
      paymentMethod: 'UPI',
      referenceNumber: '123',
      paymentDate: '2025-01-01',
      screenshotUrl: 'data:image/png;base64,iVBORw0KGgo=',
      billingMonth: '2025-01',
      status: 'pending',
      verificationDate: null,
      verifiedBy: null,
      verificationNotes: null,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    it('DENY: Payment without createdAt is denied', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      const { createdAt, ...withoutCreatedAt } = validPayment;
      await assertFails(setDoc(doc(db, 'payments', 'pay-new'), withoutCreatedAt));
    });

    it('ALLOW: Payment with valid createdAt is allowed if legitimate', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'payments', 'pay-valid-1'), validPayment));
    });

    it('DENY: Customer cannot create security deposit payment with amount below depositAmount', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'payments', 'pay-underpay'), {
        ...validPayment,
        subscriptionId: 'sub-pending',
        amount: 500, // depositAmount is 1000
        purpose: 'security_deposit'
      }));
    });

    it('ALLOW: Customer can create security deposit payment matching depositAmount', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'payments', 'pay-match'), {
        ...validPayment,
        subscriptionId: 'sub-pending',
        amount: 1000, // depositAmount is 1000
        purpose: 'security_deposit'
      }));
    });

    it('ALLOW: Payment including id matching doc ID is allowed', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'payments', 'pay-with-id'), {
        ...validPayment,
        id: 'pay-with-id',
        subscriptionId: 'sub-pending',
        amount: 1000,
        purpose: 'security_deposit'
      }));
    });

    it('DENY: Customer cannot bypass by omitting purpose or setting purpose usage on pending subscription', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'payments', 'pay-no-purpose'), {
        ...validPayment,
        subscriptionId: 'sub-pending',
        amount: 1000,
        purpose: 'usage' // MUST be security_deposit
      }));
      await assertFails(setDoc(doc(db, 'payments', 'pay-omitted-purpose'), {
        ...validPayment,
        subscriptionId: 'sub-pending',
        amount: 1000
      }));
    });

    it('ALLOW: Customer can create usage payment for active subscription regardless of amount', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'payments', 'pay-usage'), {
        ...validPayment,
        subscriptionId: 'sub-a', // active subscription
        amount: 150,
        purpose: 'usage'
      }));
    });

    it('DENY: Customer cannot create payment for another customer subscription', async () => {
      const db = env.authenticatedContext(CUSTOMER_B_UID).firestore(); // B trying to pay for A's sub
      await assertFails(setDoc(doc(db, 'payments', 'pay-cross'), {
        ...validPayment,
        customerId: CUSTOMER_B_UID // trying to bypass ownership check
      }));
    });

    it('DENY: Customer cannot inject unauthorized payment fields', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'payments', 'pay-extra'), {
        ...validPayment,
        adminNotes: 'approved'
      }));
    });
    
    it('DENY: Payment amount must be > 0', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'payments', 'pay-zero'), {
        ...validPayment,
        amount: 0
      }));
    });

    it('DENY: Payment screenshotUrl must be null or data:image/(jpeg|jpg|png|webp);base64,...', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'payments', 'pay-bad-url-js'), {
        ...validPayment,
        screenshotUrl: 'javascript:alert(1)'
      }));
      await assertFails(setDoc(doc(db, 'payments', 'pay-bad-url-http'), {
        ...validPayment,
        screenshotUrl: 'http://insecure.example.com/p.png'
      }));
      await assertFails(setDoc(doc(db, 'payments', 'pay-bad-url-https'), {
        ...validPayment,
        screenshotUrl: 'https://example.com/proof.png'
      }));
      await assertSucceeds(setDoc(doc(db, 'payments', 'pay-good-data-url'), {
        ...validPayment,
        screenshotUrl: 'data:image/png;base64,iVBORw0KGgo='
      }));
      await assertSucceeds(setDoc(doc(db, 'payments', 'pay-good-null-url'), {
        ...validPayment,
        screenshotUrl: null
      }));
    });
  });

  // =========================================================================
  // 16. CANCELLATION NOTIFICATIONS (Redesign Verification)
  // =========================================================================
  describe('16. Cancellation Notifications & State Tracking', () => {
    it('DENY: Customer cannot create privileged system_alert notifications', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'notifications', 'notif-kitchen-alert'), {
        recipientId: KITCHEN_UID,
        recipientRole: 'kitchen',
        channel: 'in_app',
        type: 'system_alert',
        title: 'Cancel',
        message: 'Order cancelled',
        createdBy: CUSTOMER_A_UID
      }));
    });

    it('ALLOW: Customer can create meal_cancelled notification for assigned delivery partner on their own order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'notifications', 'notif-driver-cancel-1'), {
        recipientId: DELIVERY_UID,
        recipientRole: 'delivery_partner',
        channel: 'in_app',
        type: 'meal_cancelled',
        title: 'Meal Cancelled: Lunch',
        message: 'Customer cancelled lunch',
        relatedEntityType: 'order',
        relatedEntityId: 'order-scheduled-dp',
        createdBy: CUSTOMER_A_UID
      }));
    });

    it('DENY: Customer cannot create meal_cancelled notification for a driver NOT assigned to the order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'notifications', 'notif-driver-cancel-wrong'), {
        recipientId: DELIVERY_B_UID,
        recipientRole: 'delivery_partner',
        channel: 'in_app',
        type: 'meal_cancelled',
        title: 'Meal Cancelled: Lunch',
        message: 'Customer cancelled lunch',
        relatedEntityType: 'order',
        relatedEntityId: 'order-scheduled-dp',
        createdBy: CUSTOMER_A_UID
      }));
    });

    it('DENY: Customer cannot create meal_cancelled notification for another customer order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'notifications', 'notif-other-order-cancel'), {
        recipientId: DELIVERY_B_UID,
        recipientRole: 'delivery_partner',
        channel: 'in_app',
        type: 'meal_cancelled',
        title: 'Meal Cancelled: Lunch',
        message: 'Customer cancelled lunch',
        relatedEntityType: 'order',
        relatedEntityId: 'order-b',
        createdBy: CUSTOMER_A_UID
      }));
    });

    it('ALLOW: Customer can create meal_cancelled notification for admin on their own order', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'notifications', 'notif-admin-cancel-1'), {
        recipientId: ADMIN_UID,
        recipientRole: 'admin',
        channel: 'in_app',
        type: 'meal_cancelled',
        title: 'Meal Cancelled: Lunch',
        message: 'Customer cancelled lunch',
        relatedEntityType: 'order',
        relatedEntityId: 'order-scheduled-dp',
        createdBy: CUSTOMER_A_UID
      }));
    });

    it('DENY: Customer cannot use meal_cancelled to message admin without a valid order of their own', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'notifications', 'notif-admin-cancel-no-order'), {
        recipientId: ADMIN_UID,
        recipientRole: 'admin',
        channel: 'in_app',
        type: 'meal_cancelled',
        title: 'Meal Cancelled: Lunch',
        message: 'Unrelated message without order',
        createdBy: CUSTOMER_A_UID
      }));
    });
  });

  // =========================================================================
  // 17. HR & FINANCIAL RULES (Advances, Payroll)
  // =========================================================================
  describe('17. HR & Financial Rules', () => {
    it('DENY: Admin cannot create salary advance with negative amount', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(setDoc(doc(db, 'salaryAdvances', 'adv-neg'), {
        staffId: KITCHEN_UID, amount: -100, status: 'pending'
      }));
    });

    it('DENY: Admin cannot create salary advance with excessively large amount', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(setDoc(doc(db, 'salaryAdvances', 'adv-huge'), {
        staffId: KITCHEN_UID, amount: 2000000, status: 'pending'
      }));
    });

    it('DENY: Admin cannot create payroll with negative salary', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(setDoc(doc(db, 'payroll', 'pr-neg'), {
        staffId: KITCHEN_UID, basicSalary: -5000, grossSalary: 0, netSalary: 0, status: 'draft'
      }));
    });

    it('ALLOW: Admin can create valid payroll', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'payroll', 'pr-valid'), {
        staffId: KITCHEN_UID, basicSalary: 15000, grossSalary: 15000, netSalary: 14000, status: 'draft'
      }));
    });

    it('ALLOW: Admin can move draft payroll to review', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'payroll', 'pr-draft'), {
          staffId: KITCHEN_UID, basicSalary: 15000, grossSalary: 15000, netSalary: 14000, status: 'draft'
        });
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'payroll', 'pr-draft'), { status: 'review' }));
    });

    it('DENY: Admin cannot pay a review payroll directly', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'payroll', 'pr-review'), {
          staffId: KITCHEN_UID, basicSalary: 15000, grossSalary: 15000, netSalary: 14000, status: 'review'
        });
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'payroll', 'pr-review'), { status: 'paid' }));
    });

    it('ALLOW: Admin can move review payroll to approved', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'payroll', 'pr-review2'), {
          staffId: KITCHEN_UID, basicSalary: 15000, grossSalary: 15000, netSalary: 14000, status: 'review'
        });
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'payroll', 'pr-review2'), { status: 'approved' }));
    });

    it('ALLOW: Admin can pay an approved payroll', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'payroll', 'pr-approved'), {
          staffId: KITCHEN_UID, basicSalary: 15000, grossSalary: 15000, netSalary: 14000, status: 'approved'
        });
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'payroll', 'pr-approved'), { status: 'paid' }));
    });

    it('DENY: Admin cannot revert a paid payroll to draft', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'payroll', 'pr-paid'), {
          staffId: KITCHEN_UID, basicSalary: 15000, grossSalary: 15000, netSalary: 14000, status: 'paid'
        });
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'payroll', 'pr-paid'), { status: 'draft' }));
    });
  });

  describe('Inventory (Finding #4 Remediation)', () => {
    it('DENY: Unauthenticated read', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'inventory', 'item1')));
    });

    it('DENY: Unauthenticated create/update/delete', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(setDoc(doc(db, 'inventory', 'item1'), { kitchenId: 'kitchen-1' }));
      await assertFails(updateDoc(doc(db, 'inventory', 'item1'), { name: 'Milk' }));
      await assertFails(deleteDoc(doc(db, 'inventory', 'item1')));
    });

    it('DENY: Customer read', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDoc(doc(db, 'inventory', 'item1')));
    });

    it('DENY: Customer create/update/delete', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'inventory', 'item1'), { kitchenId: 'kitchen-1' }));
      await assertFails(updateDoc(doc(db, 'inventory', 'item1'), { name: 'Milk' }));
      await assertFails(deleteDoc(doc(db, 'inventory', 'item1')));
    });

    it('DENY: Delivery partner read', async () => {
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertFails(getDoc(doc(db, 'inventory', 'item1')));
    });

    it('DENY: Delivery partner create/update/delete', async () => {
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertFails(setDoc(doc(db, 'inventory', 'item1'), { kitchenId: 'kitchen-1' }));
      await assertFails(updateDoc(doc(db, 'inventory', 'item1'), { name: 'Milk' }));
      await assertFails(deleteDoc(doc(db, 'inventory', 'item1')));
    });

    it('ALLOW: Kitchen staff can read inventory belonging to their own kitchen', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'inventory', 'item-k1'), { kitchenId: 'kitchen-1', name: 'Salt' });
      });
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'inventory', 'item-k1')));
    });

    it('DENY: Kitchen staff reading another kitchen\'s inventory', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'inventory', 'item-k2'), { kitchenId: 'kitchen-2', name: 'Pepper' });
      });
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(getDoc(doc(db, 'inventory', 'item-k2')));
    });

    it('ALLOW: Kitchen staff to create inventory for their own kitchen', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'inventory', 'new-item-k1'), { kitchenId: 'kitchen-1', name: 'Rice' }));
    });

    it('DENY: Kitchen staff creating inventory for another kitchen', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(setDoc(doc(db, 'inventory', 'new-item-k2'), { kitchenId: 'kitchen-2', name: 'Rice' }));
    });

    it('ALLOW: Kitchen staff updating their own kitchen\'s inventory', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'inventory', 'item-update-k1'), { kitchenId: 'kitchen-1', name: 'Salt' });
      });
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'inventory', 'item-update-k1'), { name: 'Sea Salt', kitchenId: 'kitchen-1' }));
    });

    it('DENY: Kitchen staff updating inventory belonging to another kitchen', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'inventory', 'item-update-k2'), { kitchenId: 'kitchen-2', name: 'Pepper' });
      });
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(updateDoc(doc(db, 'inventory', 'item-update-k2'), { name: 'Black Pepper', kitchenId: 'kitchen-2' }));
    });

    it('DENY: Kitchen staff changing an existing item\'s kitchenId', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'inventory', 'item-reassign-k1'), { kitchenId: 'kitchen-1', name: 'Salt' });
      });
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      // Try to reassign to kitchen-2
      await assertFails(updateDoc(doc(db, 'inventory', 'item-reassign-k1'), { kitchenId: 'kitchen-2' }));
    });

    it('DENY: Kitchen staff deleting inventory', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'inventory', 'item-delete-k1'), { kitchenId: 'kitchen-1', name: 'Salt' });
      });
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(deleteDoc(doc(db, 'inventory', 'item-delete-k1')));
    });

    it('ALLOW: Admin read', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'inventory', 'item-k2')));
    });

    it('ALLOW: Admin create', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'inventory', 'admin-item'), { kitchenId: 'kitchen-2', name: 'Admin Salt' }));
    });

    it('ALLOW: Admin update', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'inventory', 'admin-item'), { kitchenId: 'kitchen-2', name: 'Admin Salt' });
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'inventory', 'admin-item'), { kitchenId: 'kitchen-3' }));
    });

    it('ALLOW: Admin delete', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'inventory', 'admin-item'), { kitchenId: 'kitchen-2', name: 'Admin Salt' });
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(deleteDoc(doc(db, 'inventory', 'admin-item')));
    });
  });
  describe('FailureQueue (Finding #3 Remediation)', () => {
    const validFailureRecord = {
      customerId: 'cust-1',
      subscriptionId: 'sub-1',
      mealType: 'lunch',
      date: '2026-09-12',
      reason: 'Generation failed',
      attempts: 1,
      retryCount: 0,
      status: 'pending',
    };

    it('DENY: Unauthenticated create', async () => {
      const db = env.unauthenticatedContext().firestore();
      await assertFails(setDoc(doc(db, 'failureQueue', 'fq1'), validFailureRecord));
    });

    it('DENY: Customer create', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(db, 'failureQueue', 'fq2'), validFailureRecord));
    });

    it('DENY: Delivery partner create', async () => {
      const db = env.authenticatedContext(DELIVERY_UID).firestore();
      await assertFails(setDoc(doc(db, 'failureQueue', 'fq3'), validFailureRecord));
    });

    it('DENY: Kitchen staff create', async () => {
      const db = env.authenticatedContext(KITCHEN_UID).firestore();
      await assertFails(setDoc(doc(db, 'failureQueue', 'fq4'), validFailureRecord));
    });

    it('ALLOW: Admin create', async () => {
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(setDoc(doc(db, 'failureQueue', 'fq-admin'), validFailureRecord));
    });

    it('ALLOW: Admin read', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'failureQueue', 'fq-admin'), validFailureRecord);
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(getDoc(doc(db, 'failureQueue', 'fq-admin')));
    });

    it('DENY: Non-admin read', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'failureQueue', 'fq-admin'), validFailureRecord);
      });
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDoc(doc(db, 'failureQueue', 'fq-admin')));
    });

    it('ALLOW: Admin update', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'failureQueue', 'fq-admin'), validFailureRecord);
      });
      const db = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(updateDoc(doc(db, 'failureQueue', 'fq-admin'), { status: 'resolved' }));
    });

    it('DENY: Non-admin update', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'failureQueue', 'fq-admin'), validFailureRecord);
      });
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(db, 'failureQueue', 'fq-admin'), { status: 'resolved' }));
    });

    it('DENY: Nobody can delete, including admin', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'failureQueue', 'fq-admin'), validFailureRecord);
      });
      const adminDb = env.authenticatedContext(ADMIN_UID).firestore();
      await assertFails(deleteDoc(doc(adminDb, 'failureQueue', 'fq-admin')));

      const customerDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(deleteDoc(doc(customerDb, 'failureQueue', 'fq-admin')));
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 5: Accounts Invoicing, Ledger Credits & Payment Reconciliation
  // ═══════════════════════════════════════════════════════════════════════════
  describe('Phase 5: Accounts Invoicing, Ledger Credits & Payment Reconciliation Security', () => {
    it('DENY: Customer cannot forge creditBalance during account creation', async () => {
      const db = env.authenticatedContext('uid-new-customer').firestore();
      await assertFails(
        setDoc(doc(db, 'users', 'uid-new-customer'), {
          id: 'uid-new-customer',
          role: 'customer',
          email: 'new@test.com',
          creditBalance: 5000, // Attempting to forge free credit!
        }),
      );
    });

    it('DENY: Customer cannot modify their own creditBalance on profile update', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(
        updateDoc(doc(db, 'users', CUSTOMER_A_UID), {
          creditBalance: 10000,
        }),
      );
    });

    it('ALLOW: Customer can read their own ledger entries', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `users/${CUSTOMER_A_UID}/ledger`, 'entry-1'), {
          id: 'entry-1',
          customerId: CUSTOMER_A_UID,
          type: 'cycle_credit',
          amount: 500,
          balanceAfter: 500,
          reason: 'Surplus rollover',
          actorId: ADMIN_UID,
          actorRole: 'admin',
          createdAt: serverTimestamp(),
        });
      });
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(getDoc(doc(db, `users/${CUSTOMER_A_UID}/ledger`, 'entry-1')));
    });

    it('DENY: Customer cannot read another customer’s ledger entries', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `users/${CUSTOMER_A_UID}/ledger`, 'entry-1'), {
          id: 'entry-1',
          customerId: CUSTOMER_A_UID,
          type: 'cycle_credit',
          amount: 500,
          balanceAfter: 500,
          reason: 'Surplus rollover',
          actorId: ADMIN_UID,
          actorRole: 'admin',
          createdAt: serverTimestamp(),
        });
      });
      const db = env.authenticatedContext(CUSTOMER_B_UID).firestore();
      await assertFails(getDoc(doc(db, `users/${CUSTOMER_A_UID}/ledger`, 'entry-1')));
    });

    it('DENY: Customer cannot create or modify ledger entries', async () => {
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(
        setDoc(doc(db, `users/${CUSTOMER_A_UID}/ledger`, 'entry-forged'), {
          id: 'entry-forged',
          customerId: CUSTOMER_A_UID,
          type: 'cycle_credit',
          amount: 10000,
          balanceAfter: 10000,
          reason: 'Free money',
          actorId: CUSTOMER_A_UID,
          actorRole: 'admin',
          createdAt: serverTimestamp(),
        }),
      );
    });

    it('DENY: Customer cannot delete ledger entries', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `users/${CUSTOMER_A_UID}/ledger`, 'entry-del'), {
          id: 'entry-del',
          customerId: CUSTOMER_A_UID,
          type: 'cycle_credit',
          amount: 100,
          balanceAfter: 100,
          reason: 'Test',
          actorId: ADMIN_UID,
          actorRole: 'admin',
          createdAt: serverTimestamp(),
        });
      });
      const db = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(deleteDoc(doc(db, `users/${CUSTOMER_A_UID}/ledger`, 'entry-del')));
    });

    it('ALLOW: Admin can write to customer ledger and update customer credit balance', async () => {
      const adminDb = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(
        setDoc(doc(adminDb, `users/${CUSTOMER_A_UID}/ledger`, 'entry-admin'), {
          id: 'entry-admin',
          customerId: CUSTOMER_A_UID,
          type: 'manual_adjustment',
          amount: 250,
          balanceAfter: 250,
          reason: 'Admin goodwill credit',
          actorId: ADMIN_UID,
          actorRole: 'admin',
          createdAt: serverTimestamp(),
        }),
      );

      await assertSucceeds(
        updateDoc(doc(adminDb, 'users', CUSTOMER_A_UID), {
          creditBalance: 250,
        }),
      );
    });

    it('DENY: Accounts cannot write to customer ledger', async () => {
      const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();
      await assertFails(
        setDoc(doc(accountsDb, `users/${CUSTOMER_A_UID}/ledger`, 'entry-accounts'), {
          id: 'entry-accounts',
          customerId: CUSTOMER_A_UID,
          type: 'manual_adjustment',
          amount: 250,
          balanceAfter: 250,
          reason: 'Accounts credit attempt',
          actorId: ACCOUNTS_UID,
          actorRole: 'accounts',
          createdAt: serverTimestamp(),
        }),
      );
    });

    it('DENY: Payment submission with invoice belonging to another customer', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        // Customer B owns invoice-b
        await setDoc(doc(ctx.firestore(), 'invoices', 'invoice-b'), {
          id: 'invoice-b',
          customerId: CUSTOMER_B_UID,
          subscriptionId: 'sub-b',
          totalAmount: 1200,
          subtotal: 1200,
          status: 'issued',
          lineItems: [{ description: 'Meal', quantity: 1, unitPrice: 1200, amount: 1200 }],
          currency: 'INR',
        });
        await setDoc(doc(ctx.firestore(), 'subscriptions', 'sub-a'), {
          id: 'sub-a',
          customerId: CUSTOMER_A_UID,
          status: 'active',
        });
      });

      const custADb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // Customer A tries to submit a payment referencing Customer B's invoice
      await assertFails(
        setDoc(doc(custADb, 'payments', 'pay-tampered'), {
          id: 'pay-tampered',
          customerId: CUSTOMER_A_UID,
          subscriptionId: 'sub-a',
          invoiceId: 'invoice-b', // FORGED foreign invoice reference!
          amount: 1200,
          currency: 'INR',
          paymentMethod: 'upi',
          referenceNumber: 'UTR-1234567890',
          status: 'pending',
          createdAt: serverTimestamp(),
        }),
      );
    });

    it('ALLOW: Payment submission referencing own invoice', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'invoices', 'invoice-a'), {
          id: 'invoice-a',
          customerId: CUSTOMER_A_UID,
          subscriptionId: 'sub-a',
          totalAmount: 1200,
          subtotal: 1200,
          status: 'issued',
          lineItems: [{ description: 'Meal', quantity: 1, unitPrice: 1200, amount: 1200 }],
          currency: 'INR',
        });
        await setDoc(doc(ctx.firestore(), 'subscriptions', 'sub-a'), {
          id: 'sub-a',
          customerId: CUSTOMER_A_UID,
          status: 'active',
        });
      });

      const custADb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      const batch = writeBatch(custADb);
      batch.set(doc(custADb, 'payments', 'pay-valid-invoice'), {
        id: 'pay-valid-invoice',
        customerId: CUSTOMER_A_UID,
        subscriptionId: 'sub-a',
        invoiceId: 'invoice-a',
        amount: 1200,
        currency: 'INR',
        paymentMethod: 'upi',
        referenceNumber: 'UTR-1234567890',
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      batch.set(doc(custADb, 'paymentLocks', 'invoice-a'), {
        customerId: CUSTOMER_A_UID,
        invoiceId: 'invoice-a',
        paymentId: 'pay-valid-invoice',
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await assertSucceeds(batch.commit());
    });

    it('DENY/ALLOW (R5.10): paymentLocks enforces atomic single-pending-payment uniqueness per invoice', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'invoices', 'invoice-lock-a'), {
          id: 'invoice-lock-a',
          customerId: CUSTOMER_A_UID,
          subscriptionId: 'sub-a',
          totalAmount: 1200,
          subtotal: 1200,
          status: 'issued',
          lineItems: [{ description: 'Meal', quantity: 1, unitPrice: 1200, amount: 1200 }],
          currency: 'INR',
        });
        await setDoc(doc(db, 'invoices', 'invoice-lock-b'), {
          id: 'invoice-lock-b',
          customerId: CUSTOMER_B_UID,
          subscriptionId: 'sub-b',
          totalAmount: 1200,
          subtotal: 1200,
          status: 'issued',
          lineItems: [{ description: 'Meal', quantity: 1, unitPrice: 1200, amount: 1200 }],
          currency: 'INR',
        });
        await setDoc(doc(db, 'subscriptions', 'sub-a'), {
          id: 'sub-a',
          customerId: CUSTOMER_A_UID,
          status: 'active',
        });
      });

      const custADb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // 1. Payment with invoiceId WITHOUT atomic paymentLocks create -> DENY
      await assertFails(
        setDoc(doc(custADb, 'payments', 'pay-no-lock'), {
          id: 'pay-no-lock',
          customerId: CUSTOMER_A_UID,
          subscriptionId: 'sub-a',
          invoiceId: 'invoice-lock-a',
          amount: 1200,
          currency: 'INR',
          paymentMethod: 'upi',
          referenceNumber: 'UTR-NOLOCK',
          status: 'pending',
          createdAt: serverTimestamp(),
        }),
      );

      // 2. Orphan paymentLocks create WITHOUT atomic payment -> DENY
      await assertFails(
        setDoc(doc(custADb, 'paymentLocks', 'invoice-lock-a'), {
          customerId: CUSTOMER_A_UID,
          invoiceId: 'invoice-lock-a',
          paymentId: 'pay-ghost',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );

      // 3. Payment + paymentLocks for another customer's invoice -> DENY
      const badOwnerBatch = writeBatch(custADb);
      badOwnerBatch.set(doc(custADb, 'payments', 'pay-foreign-inv'), {
        id: 'pay-foreign-inv',
        customerId: CUSTOMER_A_UID,
        subscriptionId: 'sub-a',
        invoiceId: 'invoice-lock-b',
        amount: 1200,
        currency: 'INR',
        paymentMethod: 'upi',
        referenceNumber: 'UTR-FOREIGN',
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      badOwnerBatch.set(doc(custADb, 'paymentLocks', 'invoice-lock-b'), {
        customerId: CUSTOMER_A_UID,
        invoiceId: 'invoice-lock-b',
        paymentId: 'pay-foreign-inv',
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await assertFails(badOwnerBatch.commit());

      // 4. First atomic transaction creates payment + paymentLocks -> ALLOW
      await assertSucceeds(
        runTransaction(custADb, async (txn) => {
          const lockRef = doc(custADb, 'paymentLocks', 'invoice-lock-a');
          const lockSnap = await txn.get(lockRef);
          expect(lockSnap.exists()).toBe(false);
          txn.set(doc(custADb, 'payments', 'pay-lock-1'), {
            id: 'pay-lock-1',
            customerId: CUSTOMER_A_UID,
            subscriptionId: 'sub-a',
            invoiceId: 'invoice-lock-a',
            amount: 1200,
            currency: 'INR',
            paymentMethod: 'upi',
            referenceNumber: 'UTR-1',
            status: 'pending',
            createdAt: serverTimestamp(),
          });
          txn.set(lockRef, {
            customerId: CUSTOMER_A_UID,
            invoiceId: 'invoice-lock-a',
            paymentId: 'pay-lock-1',
            status: 'pending',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }),
      );

      // 5. Second submission for the SAME invoiceId while lock exists -> DENY
      const dupBatch = writeBatch(custADb);
      dupBatch.set(doc(custADb, 'payments', 'pay-lock-2'), {
        id: 'pay-lock-2',
        customerId: CUSTOMER_A_UID,
        subscriptionId: 'sub-a',
        invoiceId: 'invoice-lock-a',
        amount: 1200,
        currency: 'INR',
        paymentMethod: 'upi',
        referenceNumber: 'UTR-2',
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      dupBatch.set(doc(custADb, 'paymentLocks', 'invoice-lock-a'), {
        customerId: CUSTOMER_A_UID,
        invoiceId: 'invoice-lock-a',
        paymentId: 'pay-lock-2',
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await assertFails(dupBatch.commit());

      // 6. Customer cannot delete or update paymentLocks; Admin can delete paymentLocks
      await assertFails(deleteDoc(doc(custADb, 'paymentLocks', 'invoice-lock-a')));
      await assertFails(updateDoc(doc(custADb, 'paymentLocks', 'invoice-lock-a'), { status: 'released' }));

      const adminDb = env.authenticatedContext(ADMIN_UID).firestore();
      await assertSucceeds(deleteDoc(doc(adminDb, 'paymentLocks', 'invoice-lock-a')));
    });

    it('ALLOW/DENY (R5.16): Admin and Accounts can run collectionGroup(ledger) query including orphan-parent entries; Customer cannot', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, `users/${CUSTOMER_A_UID}/ledger`, 'cg-entry-1'), {
          id: 'cg-entry-1',
          customerId: CUSTOMER_A_UID,
          type: 'cycle_credit',
          amount: 150,
          balanceAfter: 150,
        });
        // Orphan parent: users/orphan-user-id does NOT exist
        await setDoc(doc(db, 'users/orphan-user-id/ledger', 'cg-entry-orphan'), {
          id: 'cg-entry-orphan',
          customerId: 'orphan-user-id',
          type: 'manual_adjustment',
          amount: 300,
          balanceAfter: 300,
        });
      });

      const adminDb = env.authenticatedContext(ADMIN_UID).firestore();
      const adminSnap = await assertSucceeds(getDocs(collectionGroup(adminDb, 'ledger')));
      expect(adminSnap.docs.map((d) => d.id)).toEqual(
        expect.arrayContaining(['cg-entry-1', 'cg-entry-orphan']),
      );

      const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();
      const accountsSnap = await assertSucceeds(getDocs(collectionGroup(accountsDb, 'ledger')));
      expect(accountsSnap.docs.map((d) => d.id)).toEqual(
        expect.arrayContaining(['cg-entry-1', 'cg-entry-orphan']),
      );

      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(getDocs(collectionGroup(custDb, 'ledger')));
    });

    // ── Finance Role Authorization Matrix (Admin vs Accounts) ────────────────
    describe('Finance Role Authorization Matrix (Admin vs Accounts vs Customer)', () => {
      it('ALLOW: Accounts role can read any customer invoice', async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
          await setDoc(doc(ctx.firestore(), 'invoices', 'inv-matrix-1'), {
            id: 'inv-matrix-1',
            customerId: CUSTOMER_A_UID,
            totalAmount: 1500,
            status: 'issued',
          });
        });
        const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();
        await assertSucceeds(getDoc(doc(accountsDb, 'invoices', 'inv-matrix-1')));
      });

      it('ALLOW: Accounts role can read any customer ledger entry', async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
          await setDoc(doc(ctx.firestore(), `users/${CUSTOMER_A_UID}/ledger`, 'led-matrix-1'), {
            id: 'led-matrix-1',
            customerId: CUSTOMER_A_UID,
            type: 'cycle_credit',
            amount: 200,
            balanceAfter: 200,
          });
        });
        const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();
        await assertSucceeds(getDoc(doc(accountsDb, `users/${CUSTOMER_A_UID}/ledger`, 'led-matrix-1')));
      });

      it('DENY: Accounts role cannot record offline payment (payment creation is Admin only)', async () => {
        const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();
        await assertFails(
          setDoc(doc(accountsDb, 'payments', 'pay-accounts-forged'), {
            id: 'pay-accounts-forged',
            customerId: CUSTOMER_A_UID,
            subscriptionId: 'sub-a',
            amount: 1000,
            currency: 'INR',
            paymentMethod: 'cash',
            status: 'verified',
            verifiedBy: ACCOUNTS_UID,
            createdAt: serverTimestamp(),
          }),
        );
      });

      it('DENY: Accounts role cannot approve/verify payments (payment status update is Admin only)', async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
          await setDoc(doc(ctx.firestore(), 'payments', 'pay-pending-1'), {
            id: 'pay-pending-1',
            customerId: CUSTOMER_A_UID,
            subscriptionId: 'sub-a',
            amount: 1000,
            currency: 'INR',
            status: 'pending',
          });
        });
        const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();
        await assertFails(
          updateDoc(doc(accountsDb, 'payments', 'pay-pending-1'), {
            status: 'verified',
            verifiedBy: ACCOUNTS_UID,
          }),
        );
      });

      it('DENY: Accounts role cannot modify customer creditBalance', async () => {
        const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();
        await assertFails(
          updateDoc(doc(accountsDb, 'users', CUSTOMER_A_UID), {
            creditBalance: 500,
          }),
        );
      });

      it('ALLOW: Admin role can perform payment creation, approval, and credit balance updates', async () => {
        const adminDb = env.authenticatedContext(ADMIN_UID).firestore();

        // 1. Admin creates verified payment
        await assertSucceeds(
          setDoc(doc(adminDb, 'payments', 'pay-admin-recorded'), {
            id: 'pay-admin-recorded',
            customerId: CUSTOMER_A_UID,
            subscriptionId: 'sub-a',
            amount: 1500,
            currency: 'INR',
            paymentMethod: 'cash',
            status: 'verified',
            verifiedBy: ADMIN_UID,
            createdAt: serverTimestamp(),
          }),
        );

        // 2. Admin updates creditBalance
        await assertSucceeds(
          updateDoc(doc(adminDb, 'users', CUSTOMER_A_UID), {
            creditBalance: 1500,
          }),
        );
      });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 18. PHASE 1 HARDENING NEGATIVE & REGRESSION TESTS
  // ═══════════════════════════════════════════════════════════════════════════
  describe('18. Phase 1 Hardening Security Tests', () => {
    it('DENY: Customer cannot tamper deliveryPartnerId, kitchenId, or non-owned address on order update', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await updateDoc(doc(db, 'users', CUSTOMER_A_UID), { addressIds: ['addr-a', 'addr-a2'] });
        await setDoc(doc(db, 'users', CUSTOMER_A_UID, 'addresses', 'addr-a'), {
          id: 'addr-a', line1: '1 Main', city: 'Mysuru', pincode: '570001', zoneId: 'zone-1',
        });
        await setDoc(doc(db, 'users', CUSTOMER_A_UID, 'addresses', 'addr-a2'), {
          id: 'addr-a2', line1: '9 Cross', city: 'Mysuru', pincode: '570001', zoneId: 'zone-1',
        });
        await setDoc(doc(db, 'users', CUSTOMER_B_UID, 'addresses', 'addr-b'), {
          id: 'addr-b', line1: '2 Main', city: 'Mysuru', pincode: '570001', zoneId: 'zone-1',
        });
        await setDoc(doc(db, 'deliveryZones', 'zone-1'), {
          id: 'zone-1', pincodes: ['570001'], kitchenId: 'kitchen-1',
        });
        await setDoc(doc(db, 'orders', 'ord-routing-a'), {
          customerId: CUSTOMER_A_UID,
          status: 'scheduled',
          kitchenStatus: 'scheduled',
          date: '2099-05-05',
          mealType: 'lunch',
          deliveryAddressId: 'addr-a',
          zoneId: 'zone-1',
          kitchenId: 'kitchen-1',
          deliveryPartnerId: DELIVERY_UID,
        });
      });

      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // 1. Arbitrary deliveryPartnerId
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-routing-a'), {
        deliveryAddressId: 'addr-a',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-1',
        deliveryPartnerId: DELIVERY_B_UID,
        updatedAt: new Date(),
      }));
      // 2. Mismatched kitchenId
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-routing-a'), {
        deliveryAddressId: 'addr-a',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-fake',
        deliveryPartnerId: null,
        updatedAt: new Date(),
      }));
      // 3. Another customer's address
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-routing-a'), {
        deliveryAddressId: 'addr-b',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-1',
        deliveryPartnerId: null,
        updatedAt: new Date(),
      }));
      // 4. Valid routing update switches to second owned address with matching snapshot while preserving deliveryPartnerId
      await assertSucceeds(updateDoc(doc(custDb, 'orders', 'ord-routing-a'), {
        deliveryAddressId: 'addr-a2',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-1',
        deliveryPartnerId: DELIVERY_UID,
        address: '9 Cross , Mysuru, 570001',
        addressCoords: null,
        updatedAt: new Date(),
      }));
      const updatedOrdSnap = await getDoc(doc(custDb, 'orders', 'ord-routing-a'));
      expect(updatedOrdSnap.data()?.deliveryAddressId).toBe('addr-a2');
      expect(updatedOrdSnap.data()?.address).toBe('9 Cross , Mysuru, 570001');
    });

    it('ALLOW/DENY (R3.11): Routing update requires matching address and addressCoords snapshots', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await updateDoc(doc(db, 'users', CUSTOMER_A_UID), { addressIds: ['addr-a', 'addr-geo'] });
        await setDoc(doc(db, 'users', CUSTOMER_A_UID, 'addresses', 'addr-a'), {
          id: 'addr-a', line1: '1 Main', city: 'Mysuru', pincode: '570001', zoneId: 'zone-1',
        });
        await setDoc(doc(db, 'users', CUSTOMER_A_UID, 'addresses', 'addr-geo'), {
          id: 'addr-geo', line1: '42 Lake Rd', line2: '2nd Stage', city: 'Mysuru', pincode: '570001',
          lat: 12.2958, lng: 76.6394, zoneId: 'zone-1',
        });
        await setDoc(doc(db, 'deliveryZones', 'zone-1'), {
          id: 'zone-1', pincodes: ['570001'], kitchenId: 'kitchen-1',
        });
        await setDoc(doc(db, 'orders', 'ord-snap-a'), {
          customerId: CUSTOMER_A_UID,
          status: 'scheduled',
          kitchenStatus: 'scheduled',
          date: '2099-05-05',
          mealType: 'lunch',
          deliveryAddressId: 'addr-a',
          zoneId: 'zone-1',
          kitchenId: 'kitchen-1',
          deliveryPartnerId: DELIVERY_UID,
          address: '1 Main , Mysuru, 570001',
          addressCoords: null,
        });
      });

      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // Spoofed address string -> DENY
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-snap-a'), {
        deliveryAddressId: 'addr-geo',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-1',
        deliveryPartnerId: DELIVERY_UID,
        address: '999 Spoofed St, Mysuru, 570001',
        addressCoords: { lat: 12.2958, lng: 76.6394 },
        updatedAt: new Date(),
      }));
      // Spoofed addressCoords -> DENY
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-snap-a'), {
        deliveryAddressId: 'addr-geo',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-1',
        deliveryPartnerId: DELIVERY_UID,
        address: '42 Lake Rd 2nd Stage, Mysuru, 570001',
        addressCoords: { lat: 0, lng: 0 },
        updatedAt: new Date(),
      }));
      // Missing snapshot (stale previous address) -> DENY
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-snap-a'), {
        deliveryAddressId: 'addr-geo',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-1',
        deliveryPartnerId: DELIVERY_UID,
        updatedAt: new Date(),
      }));
      // Matching address and coords snapshot -> ALLOW
      await assertSucceeds(updateDoc(doc(custDb, 'orders', 'ord-snap-a'), {
        deliveryAddressId: 'addr-geo',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-1',
        deliveryPartnerId: DELIVERY_UID,
        address: '42 Lake Rd 2nd Stage, Mysuru, 570001',
        addressCoords: { lat: 12.2958, lng: 76.6394 },
        updatedAt: new Date(),
      }));
    });

    it('ALLOW/DENY (R3.3): Zone change requires driver reset to null unless partner is active and serves new zone', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await updateDoc(doc(db, 'users', CUSTOMER_A_UID), { addressIds: ['addr-z1', 'addr-z2'] });
        await updateDoc(doc(db, 'users', DELIVERY_UID), { zoneIds: ['zone-1'] });
        await updateDoc(doc(db, 'users', DELIVERY_B_UID), { zoneIds: ['zone-1', 'zone-2'] });
        await setDoc(doc(db, 'users', CUSTOMER_A_UID, 'addresses', 'addr-z1'), {
          id: 'addr-z1', line1: '1 Main', city: 'Mysuru', pincode: '570001', zoneId: 'zone-1',
        });
        await setDoc(doc(db, 'users', CUSTOMER_A_UID, 'addresses', 'addr-z2'), {
          id: 'addr-z2', line1: '2 Cross', city: 'Mysuru', pincode: '570002', zoneId: 'zone-2',
        });
        await setDoc(doc(db, 'deliveryZones', 'zone-1'), {
          id: 'zone-1', pincodes: ['570001'], kitchenId: 'kitchen-1',
        });
        await setDoc(doc(db, 'deliveryZones', 'zone-2'), {
          id: 'zone-2', pincodes: ['570002'], kitchenId: 'kitchen-2',
        });
        await setDoc(doc(db, 'orders', 'ord-zone-a'), {
          customerId: CUSTOMER_A_UID,
          status: 'scheduled',
          kitchenStatus: 'scheduled',
          date: '2099-05-05',
          mealType: 'lunch',
          deliveryAddressId: 'addr-z1',
          zoneId: 'zone-1',
          kitchenId: 'kitchen-1',
          deliveryPartnerId: DELIVERY_UID,
          driverName: 'Driver A',
          driverPhone: '9000000001',
          address: '1 Main , Mysuru, 570001',
          addressCoords: null,
        });
        await setDoc(doc(db, 'orders', 'ord-zone-b'), {
          customerId: CUSTOMER_A_UID,
          status: 'scheduled',
          kitchenStatus: 'scheduled',
          date: '2099-05-05',
          mealType: 'lunch',
          deliveryAddressId: 'addr-z1',
          zoneId: 'zone-1',
          kitchenId: 'kitchen-1',
          deliveryPartnerId: DELIVERY_B_UID,
          driverName: 'Driver B',
          driverPhone: '9000000002',
          address: '1 Main , Mysuru, 570001',
          addressCoords: null,
        });
      });

      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // 1. Retaining DELIVERY_UID (only serves zone-1) when moving to zone-2 -> DENY
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-zone-a'), {
        deliveryAddressId: 'addr-z2',
        zoneId: 'zone-2',
        kitchenId: 'kitchen-2',
        deliveryPartnerId: DELIVERY_UID,
        address: '2 Cross , Mysuru, 570002',
        addressCoords: null,
        updatedAt: new Date(),
      }));
      // 2. Resetting deliveryPartnerId to null without resetting driverName/driverPhone -> DENY
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-zone-a'), {
        deliveryAddressId: 'addr-z2',
        zoneId: 'zone-2',
        kitchenId: 'kitchen-2',
        deliveryPartnerId: null,
        address: '2 Cross , Mysuru, 570002',
        addressCoords: null,
        updatedAt: new Date(),
      }));
      // 3. Retaining DELIVERY_B_UID (active and serves zone-2) across zone change -> ALLOW
      await assertSucceeds(updateDoc(doc(custDb, 'orders', 'ord-zone-b'), {
        deliveryAddressId: 'addr-z2',
        zoneId: 'zone-2',
        kitchenId: 'kitchen-2',
        deliveryPartnerId: DELIVERY_B_UID,
        address: '2 Cross , Mysuru, 570002',
        addressCoords: null,
        updatedAt: new Date(),
      }));
      // 4. Resetting deliveryPartnerId, driverName, and driverPhone together to null across zone change -> ALLOW
      await assertSucceeds(updateDoc(doc(custDb, 'orders', 'ord-zone-a'), {
        deliveryAddressId: 'addr-z2',
        zoneId: 'zone-2',
        kitchenId: 'kitchen-2',
        deliveryPartnerId: null,
        driverName: null,
        driverPhone: null,
        address: '2 Cross , Mysuru, 570002',
        addressCoords: null,
        updatedAt: new Date(),
      }));
    });

    it('ALLOW/DENY: Customer selectedOptionId update on order validates mealPlans slot options', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'mealPlans', 'plan-opt'), {
          id: 'plan-opt',
          optionIds: ['opt-l1', 'opt-l2', 'opt-d1'],
          lunchOptionIds: ['opt-l1', 'opt-l2'],
          dinnerOptionIds: ['opt-d1'],
        });
        await setDoc(doc(db, 'subscriptions', 'sub-opt'), {
          customerId: CUSTOMER_A_UID,
          planId: 'plan-opt',
          status: 'active',
        });
        await setDoc(doc(db, 'orders', 'ord-opt-a'), {
          customerId: CUSTOMER_A_UID,
          subscriptionId: 'sub-opt',
          status: 'scheduled',
          kitchenStatus: 'scheduled',
          date: '2099-05-05',
          mealType: 'lunch',
          selectedOptionId: 'opt-l1',
          price: 85,
        });
      });

      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // Dinner option on a lunch order -> DENY
      await assertFails(updateDoc(doc(custDb, 'orders', 'ord-opt-a'), {
        selectedOptionId: 'opt-d1',
        mealName: 'Dinner Option',
        itemsLabel: 'Subscription - lunch (Dinner Option)',
        updatedAt: new Date(),
      }));
      // Valid lunch option -> ALLOW
      await assertSucceeds(updateDoc(doc(custDb, 'orders', 'ord-opt-a'), {
        selectedOptionId: 'opt-l2',
        mealName: 'Lunch Option 2',
        itemsLabel: 'Subscription - lunch (Lunch Option 2)',
        updatedAt: new Date(),
      }));
    });

    it('ALLOW/DENY: Feedback creation supports UI fields and blocks tampering', async () => {
      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertSucceeds(setDoc(doc(custDb, 'feedback', 'fb-valid'), {
        customerId: CUSTOMER_A_UID,
        category: 'food_quality',
        message: 'Rice was slightly cold today.',
        status: 'new',
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      // Non-new status -> DENY
      await assertFails(setDoc(doc(custDb, 'feedback', 'fb-bad-status'), {
        customerId: CUSTOMER_A_UID,
        category: 'food_quality',
        message: 'Trying to mark resolved',
        status: 'resolved',
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      // Invalid category -> DENY
      await assertFails(setDoc(doc(custDb, 'feedback', 'fb-bad-cat'), {
        customerId: CUSTOMER_A_UID,
        category: 'hacked_cat',
        message: 'Invalid category',
        status: 'new',
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      // Oversized message (> 2000 chars) -> DENY
      await assertFails(setDoc(doc(custDb, 'feedback', 'fb-long'), {
        customerId: CUSTOMER_A_UID,
        category: 'other',
        message: 'x'.repeat(2001),
        status: 'new',
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
    });

    it('DENY: Deactivated customer cannot create feedback, orders, or update profile', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'users', CUSTOMER_A_UID), { isActive: false });
      });

      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(setDoc(doc(custDb, 'feedback', 'fb-inactive'), {
        customerId: CUSTOMER_A_UID,
        category: 'other',
        message: 'Deactivated user feedback',
        status: 'new',
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
      await assertFails(updateDoc(doc(custDb, 'users', CUSTOMER_A_UID), {
        fullName: 'Reactivated',
        updatedAt: new Date(),
      }));
      await assertFails(updateDoc(doc(custDb, 'orders', 'order-a'), {
        status: 'cancelled',
        updatedAt: new Date(),
      }));
    });

    it('DENY: Unassigned customer cannot read delivery partner PII; assigned customer can', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'users', CUSTOMER_A_UID), {
          deliveryPartnerId: DELIVERY_UID,
        });
      });

      const custADb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      // Unassigned partner B -> DENY
      await assertFails(getDoc(doc(custADb, 'users', DELIVERY_B_UID)));
      // Assigned partner -> ALLOW
      await assertSucceeds(getDoc(doc(custADb, 'users', DELIVERY_UID)));
    });

    it('DENY: Customer cannot modify emailVerified/passwordCreated on profile update', async () => {
      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(custDb, 'users', CUSTOMER_A_UID), {
        emailVerified: true,
        updatedAt: new Date(),
      }));
      await assertFails(updateDoc(doc(custDb, 'users', CUSTOMER_A_UID), {
        passwordCreated: true,
        updatedAt: new Date(),
      }));
    });

    it('DENY: Customer and other driver cannot read driverSessions; owner driver & admin/accounts can', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'dailyDeliveryStates', '2025-01-15', 'driverSessions', DELIVERY_UID), {
          id: DELIVERY_UID,
          date: '2025-01-15',
          status: 'in_progress',
        });
      });

      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      const driverBDb = env.authenticatedContext(DELIVERY_B_UID).firestore();
      const driverADb = env.authenticatedContext(DELIVERY_UID).firestore();
      const accountsDb = env.authenticatedContext(ACCOUNTS_UID).firestore();

      await assertFails(getDoc(doc(custDb, 'dailyDeliveryStates', '2025-01-15', 'driverSessions', DELIVERY_UID)));
      await assertFails(getDoc(doc(driverBDb, 'dailyDeliveryStates', '2025-01-15', 'driverSessions', DELIVERY_UID)));
      await assertSucceeds(getDoc(doc(driverADb, 'dailyDeliveryStates', '2025-01-15', 'driverSessions', DELIVERY_UID)));
      await assertSucceeds(getDoc(doc(accountsDb, 'dailyDeliveryStates', '2025-01-15', 'driverSessions', DELIVERY_UID)));
    });

    it('DENY: Customer cannot self-assign deliveryPartnerId on user profile create to read partner profile', async () => {
      const attackerDb = env.authenticatedContext('self-reg-attacker').firestore();
      await assertFails(setDoc(doc(attackerDb, 'users', 'self-reg-attacker'), {
        id: 'self-reg-attacker',
        role: 'customer',
        deliveryPartnerId: DELIVERY_UID,
        isActive: true,
      }));
      await assertFails(setDoc(doc(attackerDb, 'users', 'self-reg-attacker'), {
        id: 'self-reg-attacker',
        role: 'customer',
        mealDeliveryPartners: { lunch: DELIVERY_UID },
        isActive: true,
      }));
    });

    it('DENY: Customer with existing displayId cannot spam settings/userCounters increments', async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'users', CUSTOMER_A_UID), { displayId: 'MP-001' });
        await setDoc(doc(ctx.firestore(), 'settings', 'userCounters'), { customer: 1 });
      });

      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(updateDoc(doc(custDb, 'settings', 'userCounters'), { customer: 2 }));
    });

    it('DENY: Customer cannot log arbitrary auditLog action or system role', async () => {
      const custDb = env.authenticatedContext(CUSTOMER_A_UID).firestore();
      await assertFails(addDoc(collection(custDb, 'auditLogs'), {
        performedBy: CUSTOMER_A_UID,
        performedByRole: 'customer',
        action: 'arbitrary_unlisted_action',
        entityType: 'order',
        entityId: 'order-a',
        timestamp: new Date(),
      }));
      await assertFails(addDoc(collection(custDb, 'auditLogs'), {
        performedBy: CUSTOMER_A_UID,
        performedByRole: 'system',
        action: 'meal_cancelled',
        entityType: 'order',
        entityId: 'order-a',
        timestamp: new Date(),
      }));
    });
  });
});
