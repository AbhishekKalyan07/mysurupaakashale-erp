import { Page, expect } from '@playwright/test';

export class AccountsPage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async gotoDashboard() {
    await this.page.goto('/dashboard');
  }

  async verifyDashboardLoaded() {
    await expect(this.page.locator('h1', { hasText: 'Accounts Team' })).toBeVisible();
  }

  async navigateToInvoices() {
    await this.page.goto('/admin/accounts');
    await expect(this.page.getByRole('heading', { name: 'Operational Invoices Table' })).toBeVisible({ timeout: 15000 });
  }

  async verifyInvoiceGeneration() {
    await expect(this.page.getByText(/Outstanding Receivable/i).first()).toBeVisible();
  }

  async recordPayment(invoiceId: string) {
    const row = this.page.locator('tr').filter({ hasText: invoiceId }).first();
    await expect(row).toBeVisible();
    await row.locator('button[title="Record Offline Payment"]').click();
    const modal = this.page.locator('div[role="dialog"]').filter({ hasText: 'Record Offline Payment' });
    await expect(modal).toBeVisible();
    await modal.locator('input[type="number"]').fill('4500');
    await modal.locator('button:has-text("Record Payment")').click();
  }
}
