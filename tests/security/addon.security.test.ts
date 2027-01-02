import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, writeBatch } from '@firebase/firestore';
import { AVAILABLE_ADDONS } from '../../src/shared/services/business/pricingService';

const PROJECT_ID = 'demo-addon-sec';
const withEmulator = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

withEmulator('🔐 Phase D.5 — Add-on & Invoice Security Rules', () => {
  let env: RulesTestEnvironment;
  const CUSTOMER_UID = 'uid-customer-addon';
  const OTHER_CUSTOMER_UID = 'uid-other-customer';
  const ADMIN_UID = 'uid-admin-addon';

  const FUTURE_DATE = '2099-12-31';
  const PAST_DATE = '2020-01-01';

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8'),
      },
    });
  });

  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', CUSTOMER_UID), { id: CUSTOMER_UID, role: 'customer' });
      await setDoc(doc(db, 'users', OTHER_CUSTOMER_UID), { id: OTHER_CUSTOMER_UID, role: 'customer' });
      await setDoc(doc(db, 'users', ADMIN_UID), { id: ADMIN_UID, role: 'admin' });

      await setDoc(doc(db, 'deliveryZones', 'zone-1'), { id: 'zone-1', kitchenId: 'kitchen-1' });
      await setDoc(doc(db, 'subscriptions', 'sub-active'), {
        id: 'sub-active',
        customerId: CUSTOMER_UID,
        status: 'active',
        quantity: 1,
        startDate: '2026-01-01',
        endDate: '2099-12-31',
        mealPreferences: [{ mealType: 'lunch' }],
        updatedAt: new Date(),
      });
    });
  });

  afterAll(async () => {
    await env.cleanup();
  });

  // 1. Authoritative add-on order + atomic invoice mutation allowed
  it('ALLOW: Customer can create add-on order atomically with billing invoice mutation', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer`);
    const invRef = doc(db, 'invoices', 'inv_sub-active_2099-12-31');

    const batch = writeBatch(db);
    batch.set(orderRef, {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_paneer',
      addonName: 'Paneer Add-on',
      addonQuantity: 1,
      addonUnitPrice: 40,
      price: 40,
      currency: 'INR',
      status: 'scheduled',
      zoneId: 'zone-1',
      kitchenId: 'kitchen-1',
      invoiceId: 'inv_sub-active_2099-12-31',
      createdAt: new Date(),
    });
    batch.set(invRef, {
      id: 'inv_sub-active_2099-12-31',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      lineItems: [
        {
          description: 'Add-on: Paneer Add-on (LUNCH)',
          quantity: 1,
          unitPrice: 40,
          amount: 40,
          addonId: 'addon_paneer',
          mealType: 'lunch',
          orderId: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer`,
        },
      ],
      subtotal: 40,
      totalAmount: 40,
      currency: 'INR',
      status: 'issued',
      billingPeriodStart: '2026-08-01',
      billingPeriodEnd: '2099-12-31',
      dueDate: '2026-08-01',
      createdAt: new Date(),
    });

    await assertSucceeds(batch.commit());
  });

  // 1b. Authoritative Sweet ₹35 add-on order + atomic invoice mutation allowed
  it('ALLOW: Customer can create Sweet ₹35 add-on order atomically with billing invoice mutation', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_sweet`);
    const invRef = doc(db, 'invoices', 'inv_sub-active_sweet_2099-12-31');

    const batch = writeBatch(db);
    batch.set(orderRef, {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_sweet`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_sweet',
      addonName: 'Gulab Jamun (2 pcs)',
      addonQuantity: 2,
      addonUnitPrice: 35, // Authoritative price from pricingService
      price: 70,          // 35 * 2 = 70
      currency: 'INR',
      status: 'scheduled',
      zoneId: 'zone-1',
      kitchenId: 'kitchen-1',
      invoiceId: 'inv_sub-active_sweet_2099-12-31',
      createdAt: new Date(),
    });
    batch.set(invRef, {
      id: 'inv_sub-active_sweet_2099-12-31',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      lineItems: [
        {
          description: 'Add-on: Gulab Jamun (2 pcs) (LUNCH)',
          quantity: 2,
          unitPrice: 35,
          amount: 70,
          addonId: 'addon_sweet',
          mealType: 'lunch',
          orderId: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_sweet`,
        },
      ],
      subtotal: 70,
      totalAmount: 70,
      currency: 'INR',
      status: 'issued',
      billingPeriodStart: '2026-08-01',
      billingPeriodEnd: '2099-12-31',
      dueDate: '2026-08-01',
      createdAt: new Date(),
    });

    await assertSucceeds(batch.commit());
  });

  // 1c. Incorrect unit price rejected (e.g. Sweet with unitPrice 30 instead of 35)
  it('DENY: Customer attempt to create add-on with incorrect unit price is DENIED', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_sweet_wrong_unit`);
    const invRef = doc(db, 'invoices', 'inv_sub-active_sweet_wrong_unit');

    const batch = writeBatch(db);
    batch.set(orderRef, {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_sweet_wrong_unit`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_sweet',
      addonName: 'Gulab Jamun (2 pcs)',
      addonQuantity: 1,
      addonUnitPrice: 30, // WRONG! Authoritative price is 35
      price: 30,
      currency: 'INR',
      status: 'scheduled',
      invoiceId: 'inv_sub-active_sweet_wrong_unit',
      createdAt: new Date(),
    });
    batch.set(invRef, {
      id: 'inv_sub-active_sweet_wrong_unit',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      totalAmount: 30,
      subtotal: 30,
      currency: 'INR',
      status: 'issued',
      createdAt: new Date(),
    });

    await assertFails(batch.commit());
  });

  // 1d. Incorrect total calculation rejected (e.g. unitPrice 35, quantity 2, total 60 instead of 70)
  it('DENY: Customer attempt to create add-on with incorrect total calculation is DENIED', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_sweet_wrong_total`);
    const invRef = doc(db, 'invoices', 'inv_sub-active_sweet_wrong_total');

    const batch = writeBatch(db);
    batch.set(orderRef, {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_sweet_wrong_total`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_sweet',
      addonName: 'Gulab Jamun (2 pcs)',
      addonQuantity: 2,
      addonUnitPrice: 35, // Correct unit price
      price: 60,          // WRONG TOTAL! 35 * 2 != 60
      currency: 'INR',
      status: 'scheduled',
      invoiceId: 'inv_sub-active_sweet_wrong_total',
      createdAt: new Date(),
    });
    batch.set(invRef, {
      id: 'inv_sub-active_sweet_wrong_total',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      totalAmount: 60,
      subtotal: 60,
      currency: 'INR',
      status: 'issued',
      createdAt: new Date(),
    });

    await assertFails(batch.commit());
  });

  // 1e. Complete catalog alignment: every item in AVAILABLE_ADDONS is accepted and forged prices rejected
  it('VERIFY: All items in pricingService.AVAILABLE_ADDONS match Firestore rules and reject forged prices', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();

    for (const addon of AVAILABLE_ADDONS) {
      const meal = addon.applicableMealTypes[0];
      const validOrderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_${meal}_addon_${addon.id}_valid`);
      const validInvRef = doc(db, 'invoices', `inv_sub-active_catalog_${addon.id}`);

      // 1. Authoritative unit price is accepted
      const validBatch = writeBatch(db);
      validBatch.set(validOrderRef, {
        id: `ord_sub-active_${FUTURE_DATE}_${meal}_addon_${addon.id}_valid`,
        source: 'subscription',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: FUTURE_DATE,
        mealType: meal,
        isAddon: true,
        addonId: addon.id,
        addonName: addon.name,
        addonQuantity: 1,
        addonUnitPrice: addon.unitPrice,
        price: addon.unitPrice,
        currency: 'INR',
        status: 'scheduled',
        zoneId: 'zone-1',
        kitchenId: 'kitchen-1',
        invoiceId: `inv_sub-active_catalog_${addon.id}`,
        createdAt: new Date(),
      });
      validBatch.set(validInvRef, {
        id: `inv_sub-active_catalog_${addon.id}`,
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        lineItems: [
          {
            description: `Add-on: ${addon.name}`,
            quantity: 1,
            unitPrice: addon.unitPrice,
            amount: addon.unitPrice,
            addonId: addon.id,
            mealType: meal,
            orderId: `ord_sub-active_${FUTURE_DATE}_${meal}_addon_${addon.id}_valid`,
          },
        ],
        subtotal: addon.unitPrice,
        totalAmount: addon.unitPrice,
        currency: 'INR',
        status: 'issued',
        createdAt: new Date(),
      });
      await assertSucceeds(validBatch.commit());

      // 2. Forged unit price (+5) is rejected
      const forgedOrderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_${meal}_addon_${addon.id}_forged`);
      const forgedInvRef = doc(db, 'invoices', `inv_sub-active_catalog_forged_${addon.id}`);
      const forgedBatch = writeBatch(db);
      forgedBatch.set(forgedOrderRef, {
        id: `ord_sub-active_${FUTURE_DATE}_${meal}_addon_${addon.id}_forged`,
        source: 'subscription',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: FUTURE_DATE,
        mealType: meal,
        isAddon: true,
        addonId: addon.id,
        addonName: addon.name,
        addonQuantity: 1,
        addonUnitPrice: addon.unitPrice + 5, // Forged!
        price: addon.unitPrice + 5,
        currency: 'INR',
        status: 'scheduled',
        invoiceId: `inv_sub-active_catalog_forged_${addon.id}`,
        createdAt: new Date(),
      });
      forgedBatch.set(forgedInvRef, {
        id: `inv_sub-active_catalog_forged_${addon.id}`,
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        totalAmount: addon.unitPrice + 5,
        subtotal: addon.unitPrice + 5,
        currency: 'INR',
        status: 'issued',
        createdAt: new Date(),
      });
      await assertFails(forgedBatch.commit());
    }
  });

  // 2. Direct creation without invoice (orphan add-on) denied
  it('DENY: Customer attempt to create add-on order WITHOUT invoice mutation is DENIED', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer_orphan`);
    await assertFails(
      setDoc(orderRef, {
        id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer_orphan`,
        source: 'subscription',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: FUTURE_DATE,
        mealType: 'lunch',
        isAddon: true,
        addonId: 'addon_paneer',
        addonName: 'Paneer Add-on',
        addonQuantity: 1,
        addonUnitPrice: 40,
        price: 40,
        currency: 'INR',
        status: 'scheduled',
        invoiceId: 'inv_non_existent',
        createdAt: new Date(),
      })
    );
  });

  // 3. Direct creation pointing to existing invoice without mutating its total is denied
  it('DENY: Customer attempt to link add-on to existing invoice WITHOUT updating invoice total is DENIED', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'invoices', 'inv-existing-static'), {
        id: 'inv-existing-static',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        totalAmount: 100,
        subtotal: 100,
        currency: 'INR',
        status: 'issued',
        lineItems: [],
        createdAt: new Date(),
      });
    });

    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer_static`);
    // Attempting to write order referencing existing invoice WITHOUT updating the invoice total by 40
    await assertFails(
      setDoc(orderRef, {
        id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer_static`,
        source: 'subscription',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: FUTURE_DATE,
        mealType: 'lunch',
        isAddon: true,
        addonId: 'addon_paneer',
        addonName: 'Paneer Add-on',
        addonQuantity: 1,
        addonUnitPrice: 40,
        price: 40,
        currency: 'INR',
        status: 'scheduled',
        invoiceId: 'inv-existing-static',
        createdAt: new Date(),
      })
    );
  });

  // 4. Forged add-on price denied
  it('DENY: Customer cannot forge add-on price (e.g. ₹1 instead of ₹40)', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer_forged`);
    await assertFails(
      setDoc(orderRef, {
        id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer_forged`,
        source: 'subscription',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: FUTURE_DATE,
        mealType: 'lunch',
        isAddon: true,
        addonId: 'addon_paneer',
        addonName: 'Paneer Add-on',
        addonQuantity: 1,
        addonUnitPrice: 1, // FORGED! Authoritative unit price is 40
        price: 1,         // FORGED!
        currency: 'INR',
        status: 'scheduled',
        invoiceId: 'inv-any',
        createdAt: new Date(),
      })
    );
  });

  // 5. Cutoff enforcement
  it('DENY: Customer cannot create add-on order after cutoff (past date)', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${PAST_DATE}_lunch_addon_addon_paneer`);
    await assertFails(
      setDoc(orderRef, {
        id: `ord_sub-active_${PAST_DATE}_lunch_addon_addon_paneer`,
        source: 'subscription',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: PAST_DATE,
        mealType: 'lunch',
        isAddon: true,
        addonId: 'addon_paneer',
        addonName: 'Paneer Add-on',
        addonQuantity: 1,
        addonUnitPrice: 40,
        price: 40,
        currency: 'INR',
        status: 'scheduled',
        invoiceId: 'inv-any',
        createdAt: new Date(),
      })
    );
  });

  // 6. Unauthorized customer denied
  it('DENY: Unauthorized customer cannot create add-on order for another customer', async () => {
    const db = env.authenticatedContext(OTHER_CUSTOMER_UID).firestore();
    const orderRef = doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer`);
    await assertFails(
      setDoc(orderRef, {
        id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_addon_paneer`,
        source: 'subscription',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: FUTURE_DATE,
        mealType: 'lunch',
        isAddon: true,
        addonId: 'addon_paneer',
        addonName: 'Paneer Add-on',
        addonQuantity: 1,
        addonUnitPrice: 40,
        price: 40,
        currency: 'INR',
        status: 'scheduled',
        invoiceId: 'inv-any',
        createdAt: new Date(),
      })
    );
  });

  // 7. Forged invoice total denied
  it('DENY: Customer cannot create invoice with forged or negative total amount', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const invRef = doc(db, 'invoices', 'inv_sub-active_2026-12-31');
    await assertFails(
      setDoc(invRef, {
        id: 'inv_sub-active_2026-12-31',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        lineItems: [
          {
            description: 'Add-on: Paneer Add-on (LUNCH)',
            quantity: 1,
            unitPrice: 40,
            amount: 40,
            addonId: 'addon_paneer',
            mealType: 'lunch',
          },
        ],
        subtotal: 40,
        taxRate: 0,
        taxAmount: 0,
        totalAmount: 1, // FORGED! Line item is 40 but totalAmount forged to 1
        currency: 'INR',
        status: 'issued',
        billingPeriodStart: '2026-08-01',
        billingPeriodEnd: '2026-12-31',
        dueDate: '2026-08-01',
        createdAt: new Date(),
      })
    );
  });

  // 8. Direct financial manipulation denied
  it('DENY: Customer cannot directly update invoice status to paid', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'invoices', 'inv-to-tamper'), {
        id: 'inv-to-tamper',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        totalAmount: 40,
        subtotal: 40,
        currency: 'INR',
        status: 'issued',
        lineItems: [],
        createdAt: new Date(),
      });
    });

    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const invRef = doc(db, 'invoices', 'inv-to-tamper');
    // Attempting to change status to paid without payment
    await assertFails(
      updateDoc(invRef, {
        status: 'paid',
        paidAt: new Date(),
      })
    );
  });

  it('DENY: Customer cannot set paidAmount on add-on invoice create or tamper paidAmount on update', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    await assertFails(
      setDoc(doc(db, 'invoices', 'inv-forged-paid-create'), {
        id: 'inv-forged-paid-create',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        totalAmount: 40,
        subtotal: 40,
        paidAmount: 40,
        currency: 'INR',
        status: 'issued',
        lineItems: [{ description: 'Paneer', amount: 40 }],
        createdAt: new Date(),
      })
    );

    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'invoices', 'inv-to-tamper-paid'), {
        id: 'inv-to-tamper-paid',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        totalAmount: 40,
        subtotal: 40,
        paidAmount: 0,
        currency: 'INR',
        status: 'issued',
        lineItems: [{ description: 'Paneer', amount: 40 }],
        createdAt: new Date(),
      });
    });

    await assertFails(
      updateDoc(doc(db, 'invoices', 'inv-to-tamper-paid'), {
        lineItems: [
          { description: 'Paneer', amount: 40 },
          { description: 'Curd', amount: 20 },
        ],
        subtotal: 60,
        totalAmount: 60,
        paidAmount: 60,
        updatedAt: new Date(),
      })
    );
  });

  it('DENY: Customer cannot create add-on with mismatched mealQuantity or inapplicable mealType', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    const batch1 = writeBatch(db);
    batch1.set(doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_mismatch`), {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_mismatch`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_paneer',
      addonName: 'Paneer Add-on',
      addonQuantity: 1,
      mealQuantity: 5,
      addonUnitPrice: 40,
      price: 40,
      currency: 'INR',
      status: 'scheduled',
      invoiceId: 'inv_addon_mismatch',
      createdAt: new Date(),
    });
    batch1.set(doc(db, 'invoices', 'inv_addon_mismatch'), {
      id: 'inv_addon_mismatch',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      lineItems: [{ description: 'Paneer', amount: 40 }],
      subtotal: 40,
      totalAmount: 40,
      currency: 'INR',
      status: 'issued',
      createdAt: new Date(),
    });
    await assertFails(batch1.commit());

    const batch2 = writeBatch(db);
    batch2.set(doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_vada`), {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_vada`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_vada', // breakfast-only add-on on lunch!
      addonName: 'Medu Vada',
      addonQuantity: 1,
      addonUnitPrice: 25,
      price: 25,
      currency: 'INR',
      status: 'scheduled',
      invoiceId: 'inv_addon_vada_bad_slot',
      createdAt: new Date(),
    });
    batch2.set(doc(db, 'invoices', 'inv_addon_vada_bad_slot'), {
      id: 'inv_addon_vada_bad_slot',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      lineItems: [{ description: 'Vada', amount: 25 }],
      subtotal: 25,
      totalAmount: 25,
      currency: 'INR',
      status: 'issued',
      createdAt: new Date(),
    });
    await assertFails(batch2.commit());
  });

  it('DENY: Customer cannot forge confirmedRefunds, depositHeld, or non-list lineItems on invoice create', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    await assertFails(
      setDoc(doc(db, 'invoices', 'inv-forged-refund'), {
        id: 'inv-forged-refund',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        totalAmount: 40,
        subtotal: 40,
        confirmedRefunds: 500,
        currency: 'INR',
        status: 'issued',
        lineItems: [{ description: 'Paneer', amount: 40 }],
        createdAt: new Date(),
      })
    );
    await assertFails(
      setDoc(doc(db, 'invoices', 'inv-forged-deposit'), {
        id: 'inv-forged-deposit',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        totalAmount: 40,
        subtotal: 40,
        depositHeld: 1000,
        currency: 'INR',
        status: 'issued',
        lineItems: [{ description: 'Paneer', amount: 40 }],
        createdAt: new Date(),
      })
    );
    await assertFails(
      setDoc(doc(db, 'invoices', 'inv-nonlist-items'), {
        id: 'inv-nonlist-items',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        totalAmount: 40,
        subtotal: 40,
        currency: 'INR',
        status: 'issued',
        lineItems: { a: 1 },
        createdAt: new Date(),
      })
    );
  });

  it('DENY: Customer cannot self-cancel isAddon order, while legacy order without isAddon can still be cancelled (M2)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'orders', 'addon-ord-1'), {
        id: 'addon-ord-1',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: FUTURE_DATE,
        mealType: 'lunch',
        status: 'scheduled',
        isAddon: true,
        price: 40,
      });
      await setDoc(doc(adminDb, 'orders', 'legacy-ord-1'), {
        id: 'legacy-ord-1',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        date: FUTURE_DATE,
        mealType: 'lunch',
        status: 'scheduled',
        price: 100,
      });
    });

    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    await assertFails(
      updateDoc(doc(db, 'orders', 'addon-ord-1'), {
        status: 'cancelled',
        updatedAt: new Date(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(db, 'orders', 'legacy-ord-1'), {
        status: 'cancelled',
        updatedAt: new Date(),
      })
    );
  });

  it('DENY: Customer cannot update open invoice with non-list lineItems or decreased subtotal (M6)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'invoices', 'inv-open-update'), {
        id: 'inv-open-update',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        lineItems: [{ description: 'Item 1', amount: 40 }],
        subtotal: 40,
        totalAmount: 40,
        status: 'issued',
      });
    });

    const db = env.authenticatedContext(CUSTOMER_UID).firestore();
    await assertFails(
      updateDoc(doc(db, 'invoices', 'inv-open-update'), {
        lineItems: { 0: { description: 'Item 1' }, 1: { description: 'Item 2' } },
        subtotal: 80,
        totalAmount: 80,
        updatedAt: new Date(),
      })
    );
    await assertFails(
      updateDoc(doc(db, 'invoices', 'inv-open-update'), {
        lineItems: [
          { description: 'Item 1', amount: 40 },
          { description: 'Item 2', amount: -10 },
        ],
        subtotal: 30,
        totalAmount: 30,
        updatedAt: new Date(),
      })
    );
  });

  it('DENY (R3.6): Customer cannot create add-on order with missing/mismatched lineItem or standalone invoice', async () => {
    const db = env.authenticatedContext(CUSTOMER_UID).firestore();

    // 1. Add-on order + invoice where invoice lineItem omits orderId
    const batchNoOrderId = writeBatch(db);
    batchNoOrderId.set(doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_no_line_ord`), {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_no_line_ord`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_paneer',
      addonName: 'Paneer Add-on',
      addonQuantity: 1,
      addonUnitPrice: 40,
      price: 40,
      currency: 'INR',
      status: 'scheduled',
      invoiceId: 'inv_addon_no_line_ord',
      createdAt: new Date(),
    });
    batchNoOrderId.set(doc(db, 'invoices', 'inv_addon_no_line_ord'), {
      id: 'inv_addon_no_line_ord',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      lineItems: [{ description: 'Paneer', amount: 40 }], // Missing orderId!
      subtotal: 40,
      totalAmount: 40,
      currency: 'INR',
      status: 'issued',
      createdAt: new Date(),
    });
    await assertFails(batchNoOrderId.commit());

    // 2. Standalone customer invoice without atomic add-on order creation
    await assertFails(
      setDoc(doc(db, 'invoices', 'inv_standalone_no_order'), {
        id: 'inv_standalone_no_order',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        lineItems: [{ description: 'Paneer', amount: 40, orderId: 'nonexistent-order-id' }],
        subtotal: 40,
        totalAmount: 40,
        currency: 'INR',
        status: 'issued',
        createdAt: new Date(),
      }),
    );
  });

  it('ALLOW/DENY (R3.2): Customer add-on invoice update enforces ordered prefix equality on empty and non-empty lineItems', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'invoices', 'inv-prefix-empty'), {
        id: 'inv-prefix-empty',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        lineItems: [],
        subtotal: 0,
        totalAmount: 0,
        currency: 'INR',
        status: 'issued',
      });
      await setDoc(doc(adminDb, 'invoices', 'inv-prefix-dupes'), {
        id: 'inv-prefix-dupes',
        customerId: CUSTOMER_UID,
        subscriptionId: 'sub-active',
        lineItems: [
          { orderId: 'ord-1', amount: 40 },
          { orderId: 'ord-1', amount: 40 },
          { orderId: 'ord-2', amount: 20 },
        ],
        subtotal: 100,
        totalAmount: 100,
        currency: 'INR',
        status: 'issued',
      });
    });

    const db = env.authenticatedContext(CUSTOMER_UID).firestore();

    // 1. Empty prev.lineItems -> ALLOW appending 1 matching add-on line item
    const emptyBatch = writeBatch(db);
    emptyBatch.set(doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_empty_prefix`), {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_empty_prefix`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_paneer',
      addonName: 'Paneer Add-on',
      addonQuantity: 1,
      addonUnitPrice: 40,
      price: 40,
      currency: 'INR',
      status: 'scheduled',
      zoneId: 'zone-1',
      kitchenId: 'kitchen-1',
      invoiceId: 'inv-prefix-empty',
      createdAt: new Date(),
    });
    emptyBatch.update(doc(db, 'invoices', 'inv-prefix-empty'), {
      lineItems: [
        { orderId: `ord_sub-active_${FUTURE_DATE}_lunch_addon_empty_prefix`, amount: 40 },
      ],
      subtotal: 40,
      totalAmount: 40,
      updatedAt: new Date(),
    });
    await assertSucceeds(emptyBatch.commit());

    // 2. Non-empty prev.lineItems with reordered prefix -> DENY
    const reorderBatch = writeBatch(db);
    reorderBatch.set(doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_reorder`), {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_reorder`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_curd',
      addonName: 'Curd',
      addonQuantity: 1,
      addonUnitPrice: 20,
      price: 20,
      currency: 'INR',
      status: 'scheduled',
      zoneId: 'zone-1',
      kitchenId: 'kitchen-1',
      invoiceId: 'inv-prefix-dupes',
      createdAt: new Date(),
    });
    reorderBatch.update(doc(db, 'invoices', 'inv-prefix-dupes'), {
      lineItems: [
        { orderId: 'ord-2', amount: 20 },
        { orderId: 'ord-1', amount: 40 },
        { orderId: 'ord-1', amount: 40 },
        { orderId: `ord_sub-active_${FUTURE_DATE}_lunch_addon_reorder`, amount: 20 },
      ],
      subtotal: 120,
      totalAmount: 120,
      updatedAt: new Date(),
    });
    await assertFails(reorderBatch.commit());

    // 3. Non-empty prev.lineItems dropping duplicate count (replacing [ord-1, ord-1, ord-2] with [ord-1, ord-2, ord-2]) -> DENY
    const dropDupeBatch = writeBatch(db);
    dropDupeBatch.set(doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_dropdupe`), {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_dropdupe`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_curd',
      addonName: 'Curd',
      addonQuantity: 1,
      addonUnitPrice: 20,
      price: 20,
      currency: 'INR',
      status: 'scheduled',
      zoneId: 'zone-1',
      kitchenId: 'kitchen-1',
      invoiceId: 'inv-prefix-dupes',
      createdAt: new Date(),
    });
    dropDupeBatch.update(doc(db, 'invoices', 'inv-prefix-dupes'), {
      lineItems: [
        { orderId: 'ord-1', amount: 40 },
        { orderId: 'ord-2', amount: 20 },
        { orderId: 'ord-2', amount: 20 },
        { orderId: `ord_sub-active_${FUTURE_DATE}_lunch_addon_dropdupe`, amount: 20 },
      ],
      subtotal: 120,
      totalAmount: 120,
      updatedAt: new Date(),
    });
    await assertFails(dropDupeBatch.commit());

    // 4. Non-empty prev.lineItems preserving exact ordered prefix -> ALLOW
    const validAppendBatch = writeBatch(db);
    validAppendBatch.set(doc(db, 'orders', `ord_sub-active_${FUTURE_DATE}_lunch_addon_valid_append`), {
      id: `ord_sub-active_${FUTURE_DATE}_lunch_addon_valid_append`,
      source: 'subscription',
      customerId: CUSTOMER_UID,
      subscriptionId: 'sub-active',
      date: FUTURE_DATE,
      mealType: 'lunch',
      isAddon: true,
      addonId: 'addon_curd',
      addonName: 'Curd',
      addonQuantity: 1,
      addonUnitPrice: 20,
      price: 20,
      currency: 'INR',
      status: 'scheduled',
      zoneId: 'zone-1',
      kitchenId: 'kitchen-1',
      invoiceId: 'inv-prefix-dupes',
      createdAt: new Date(),
    });
    validAppendBatch.update(doc(db, 'invoices', 'inv-prefix-dupes'), {
      lineItems: [
        { orderId: 'ord-1', amount: 40 },
        { orderId: 'ord-1', amount: 40 },
        { orderId: 'ord-2', amount: 20 },
        { orderId: `ord_sub-active_${FUTURE_DATE}_lunch_addon_valid_append`, amount: 20 },
      ],
      subtotal: 120,
      totalAmount: 120,
      updatedAt: new Date(),
    });
    await assertSucceeds(validAppendBatch.commit());
  });
});
