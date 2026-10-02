import postgres from "postgres";

export async function clearTestDatabase(): Promise<void> {
  // Используем твою реальную переменную прямого подключения
  const connectionString = process.env.DATABASE_URL_MIGRATION;
  if (!connectionString) {
    throw new Error(
      "❌ DATABASE_URL_MIGRATION is not defined in test environment",
    );
  }

  const sql = postgres(connectionString, { max: 1, prepare: false });

  try {
    console.log("⏳ Clearing test database tables...");

    await sql`
      TRUNCATE TABLE 
        shared.saga_processes, 
        shared.outbox_events,
        users.users, 
        users.device_tokens, 
        users.user_addresses,
        catalog.categories, 
        catalog.products,
        inventory.inventories,
        billing.invoices, 
        billing.transactions, 
        billing.vendor_balances, 
        billing.platform_balances,
        notifications.notification_logs
      RESTART IDENTITY CASCADE;
    `;

    console.log("✨ Test database tables successfully truncated.");
  } catch (error) {
    console.error("❌ Failed to truncate test database:", error);
    throw error;
  } finally {
    await sql.end();
  }
}
