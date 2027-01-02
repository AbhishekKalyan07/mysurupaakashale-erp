import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const ADMIN_UID = 'pb-admin';
const ACCOUNTS_UID = 'pb-accounts';
const KITCHEN_A_UID = 'pb-kitchen-a';
const KITCHEN_B_UID = 'pb-kitchen-b';
const CUSTOMER_UID = 'pb-customer';
const INACTIVE_UID = 'pb-inactive';
const UNVERIFIED_UID = 'pb-unverified';

let env: RulesTestEnvironment;

beforeAll(async () => {
  const rules = readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8');
  env = await initializeTestEnvironment({
    projectId: 'demo-prod-blockers',
    firestore: { rules },
  });
});

afterAll(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', ADMIN_UID), { id: ADMIN_UID, role: 'admin', isActive: true });
    await setDoc(doc(db, 'users', ACCOUNTS_UID), { id: ACCOUNTS_UID, role: 'accounts', isActive: true });
    await setDoc(doc(db, 'users', KITCHEN_A_UID), { id: KITCHEN_A_UID, role: 'kitchen', isActive: true, kitchenId: 'K-A' });
    await setDoc(doc(db, 'users', KITCHEN_B_UID), { id: KITCHEN_B_UID, role: 'kitchen', isActive: true, kitchenId: 'K-B' });
    await setDoc(doc(db, 'users', CUSTOMER_UID), { id: CUSTOMER_UID, role: 'customer', isActive: true });
    await setDoc(doc(db, 'users', INACTIVE_UID), { id: INACTIVE_UID, role: 'customer', isActive: false });
    await setDoc(doc(db, 'users', UNVERIFIED_UID), { id: UNVERIFIED_UID, role: 'customer', isActive: true });
    await setDoc(doc(db, 'users', CUSTOMER_UID, 'addresses', 'addr-1'), { id: 'addr-1', line1: 'Mysuru' });
    await setDoc(doc(db, 'mealPlans', 'plan-1'), { id: 'plan-1', pricePerDay: 150, pricingMatrix: { lunch: 150 } });
    await setDoc(doc(db, 'deliveryZones', 'zone-a'), { id: 'zone-a', kitchenId: 'K-A' });
    await setDoc(doc(db, 'addons', 'addon-1'), { id: 'addon-1', name: 'Sweet', price: 30, isActive: true, allowedMealTypes: ['lunch'] });
    await setDoc(doc(db, 'subscriptions', 'sub-active-a'), {
      id: 'sub-active-a',
      customerId: CUSTOMER_UID,
      planId: 'plan-1',
      status: 'active',
      kitchenId: 'K-A',
      quantity: 1,
      mealPreferences: ['lunch'],
    });
    await setDoc(doc(db, 'subscriptions', 'sub-paused'), {
      id: 'sub-paused',
      customerId: CUSTOMER_UID,
      planId: 'plan-1',
      status: 'paused',
      kitchenId: 'K-A',
      quantity: 1,
      mealPreferences: ['lunch'],
    });
    await setDoc(doc(db, 'subscriptions', 'sub-active-a', 'skips', '2099-01-01'), {
      mealTypes: ['lunch'],
    });
    await setDoc(doc(db, 'deliveries', 'del-a'), {
      id: 'del-a',
      customerId: CUSTOMER_UID,
      deliveryPartnerId: 'drv-1',
      kitchenId: 'K-A',
    });
    await setDoc(doc(db, 'orderGenerationRuns', 'run-1'), { id: 'run-1', status: 'completed' });
    await setDoc(doc(db, 'invoices', 'inv-paid'), {
      id: 'inv-paid',
      invoiceNumber: 'INV-2099-00001',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active-a',
      currency: 'INR',
      status: 'paid',
      totalAmount: 1000,
      paidAmount: 1000,
      collectedAmount: 1000,
      creditApplied: 0,
      confirmedRefunds: 0,
      createdAt: new Date(),
    });
    await setDoc(doc(db, 'invoices', 'inv-issued'), {
      id: 'inv-issued',
      invoiceNumber: 'INV-2099-00002',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active-a',
      currency: 'INR',
      status: 'issued',
      totalAmount: 1000,
      paidAmount: 0,
      collectedAmount: 0,
      creditApplied: 0,
      confirmedRefunds: 0,
      createdAt: new Date(),
    });
    const yr = String(new Date().getUTCFullYear());
    await setDoc(doc(db, 'settings', 'invoiceCounters'), { [yr]: 5 });
    await setDoc(doc(db, 'settings', 'business'), { appName: 'MP' });
  });
});

describe('Phase B Production Blocker Security Rules', () => {
  it('blocks accounts from mutating immutable fields or reopening paid invoices', async () => {
    const db = env.authenticatedContext(ACCOUNTS_UID).firestore();
    await assertFails(updateDoc(doc(db, 'invoices', 'inv-issued'), { customerId: 'other-cust' }));
    await assertFails(updateDoc(doc(db, 'invoices', 'inv-paid'), { status: 'draft' }));
    await assertFails(updateDoc(doc(db, 'invoices', 'inv-issued'), { totalAmount: -10 }));
    await assertSucceeds(updateDoc(doc(db, 'invoices', 'inv-issued'), { status: 'paid', paidAmount: 1000 }));
  });

  it('blocks accounts from injecting arbitrary fields on invoice create', async () => {
    const db = env.authenticatedContext(ACCOUNTS_UID).firestore();
    await assertFails(setDoc(doc(db, 'invoices', 'inv-bad-field'), {
      id: 'inv-bad-field',
      customerId: CUSTOMER_UID,
      status: 'issued',
      totalAmount: 100,
      evilFlag: true,
    }));
  });

  it('blocks customer addon order & invoice on non-active subscription', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, 'orders', 'ord-addon-paused'), {
      id: 'ord-addon-paused',
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-paused',
      planTier: 'basic',
      mealType: 'lunch',
      date: '2099-05-05',
      isAddon: true,
      addonId: 'addon-1',
      addonUnitPrice: 30,
      addonQuantity: 1,
      price: 30,
      currency: 'INR',
      status: 'scheduled',
      zoneId: 'zone-a',
      kitchenId: 'K-A',
      invoiceId: 'inv_addon_paused',
      createdAt: new Date(),
    });
    batch.set(doc(db, 'invoices', 'inv_addon_paused'), {
      id: 'inv_addon_paused',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-paused',
      status: 'issued',
      subtotal: 30,
      totalAmount: 30,
      currency: 'INR',
      lineItems: [{ orderId: 'ord-addon-paused', amount: 30 }],
    });
    await assertFails(batch.commit());
  });

  it('caps customer subscription quantity self-update at 10', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    await assertFails(updateDoc(doc(db, 'subscriptions', 'sub-active-a'), { quantity: 11, updatedAt: new Date() }));
    await assertSucceeds(updateDoc(doc(db, 'subscriptions', 'sub-active-a'), { quantity: 10, updatedAt: new Date() }));
  });

  it('blocks deactivated users from reading own profile/settings/subscriptions', async () => {
    const db = env.authenticatedContext(INACTIVE_UID).firestore();
    await assertFails(getDoc(doc(db, 'users', INACTIVE_UID)));
    await assertFails(getDoc(doc(db, 'settings', 'business')));
    await assertFails(getDoc(doc(db, 'addons', 'addon-1')));
  });

  it('blocks cross-kitchen reads of subscriptions, skips, deliveries, and orderGenerationRuns', async () => {
    const dbA = env.authenticatedContext(KITCHEN_A_UID).firestore();
    const dbB = env.authenticatedContext(KITCHEN_B_UID).firestore();

    await assertSucceeds(getDoc(doc(dbA, 'subscriptions', 'sub-active-a')));
    await assertSucceeds(getDoc(doc(dbA, 'subscriptions', 'sub-active-a', 'skips', '2099-01-01')));
    await assertSucceeds(getDoc(doc(dbA, 'deliveries', 'del-a')));

    await assertFails(getDoc(doc(dbB, 'subscriptions', 'sub-active-a')));
    await assertFails(getDoc(doc(dbB, 'subscriptions', 'sub-active-a', 'skips', '2099-01-01')));
    await assertFails(getDoc(doc(dbB, 'deliveries', 'del-a')));
    await assertFails(getDoc(doc(dbA, 'orderGenerationRuns', 'run-1')));
  });

  it('blocks accounts from resetting invoiceCounters backwards', async () => {
    const db = env.authenticatedContext(ACCOUNTS_UID).firestore();
    const yr = String(new Date().getUTCFullYear());
    await assertFails(updateDoc(doc(db, 'settings', 'invoiceCounters'), { [yr]: 1 }));
    await assertSucceeds(updateDoc(doc(db, 'settings', 'invoiceCounters'), { [yr]: 6 }));
  });

  it('blocks unverified email customer from mutating subscription', async () => {
    const db = env.authenticatedContext(UNVERIFIED_UID, {
      email: 'unverified@example.com',
      email_verified: false,
    }).firestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'subscriptions', 'sub-unv'), {
        id: 'sub-unv',
        customerId: UNVERIFIED_UID,
        planId: 'plan-1',
        status: 'active',
        kitchenId: 'K-A',
        quantity: 1,
      });
    });
    await assertFails(updateDoc(doc(db, 'subscriptions', 'sub-unv'), { quantity: 2, updatedAt: new Date() }));
  });
});
