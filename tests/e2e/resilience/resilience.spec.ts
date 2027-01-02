import { test, expect } from '../shared/fixtures';

test.describe('Offline and Resilience Checks', () => {
  test('gracefully handles offline mode', async ({ customerPage }) => {
    await customerPage.goto('/customer');
    await expect(customerPage.locator('h1', { hasText: 'Customer' })).toBeVisible();

    // Go offline
    await customerPage.context().setOffline(true);
    
    // Verify non-blocking offline banner appears while main dashboard stays visible/usable
    const offlineBanner = customerPage.getByTestId('offline-banner');
    await expect(offlineBanner).toBeVisible();
    await expect(customerPage.locator('h1', { hasText: 'Customer' })).toBeVisible();

    // Go online and confirm banner clears
    await customerPage.context().setOffline(false);
    await expect(offlineBanner).toBeHidden();
  });
});
