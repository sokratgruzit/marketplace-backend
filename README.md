Act as a Senior Backend Developer. I am pasting the complete context, architecture, domain isolation parameters, and full codebase status of a Node.js marketplace monolith we have been building step-by-step and recently refactored into a Hybrid Transactional Saga-Orchestrator pattern. Analyze this snapshot to seamlessly continue the development from this exact point. Do not refactor existing structures unless explicitly asked.

===============================================================================

1. # TECH STACK, POLICIES & CORE ARCHITECTURAL PATTERNS

- Runtime: Node.js (ESM modules via "type": "module" in package.json)
- Language: TypeScript with strict typing. Compiler options: "moduleResolution": "Bundler", "target": "ES2022"
- Web Framework: Express.js (strict JSON API, asynchronous endpoints)
- Database & ORM: Supabase (PostgreSQL) connected via Drizzle ORM and postgres-js driver. Database config uses { prepare: false } to support Supabase Connection Pooler transaction mode stability.
- Distributed Engine: Redis (7.2-alpine in Docker, port 6379, configured with `--appendonly yes` persistence) as the high-speed engine for async task processing.
- Task Queue Framework: BullMQ + ioredis integrated into the application layer for state-machine orchestration and atomic task queue execution with { concurrency: 1 } to guarantee strict FIFO processing.
- Architectural Model (Hybrid Transactional Saga): The system utilizes a Stateful Orchestrator pattern for multi-module distributed transactions (Checkout/Payment loop).
  - Reliability Layer: All business processes write their current phase to the `shared.saga_processes` table in PostgreSQL inside atomic module transactions.
  - Performance Layer: Upon DB transaction commit, the application pushes a lightweight trigger (Saga UUID) to Redis/BullMQ to instantly awaken background workers, ensuring zero-latency transitions and complete elimination of HTTP race conditions.
- Module Isolation (Strict Constraint): The application follows a Modular Monolith architecture. Modules (users, catalog, cart, orders, billing, inventory, notifications, saga) are physically isolated on both the codebase level and database level. Modules DO NOT import schemas or internal tables from each other. Cross-module data consistency is handled exclusively via flat data types (e.g., storing a vendor_id or product_id as a flat UUID column without hard foreign key references) and direct service calls coordinated by the Saga Module.
- Financial Accuracy Policy: All financial numbers, prices, balances, and invoice amounts are strictly managed as integers representing minimal fractions (cents/kopecks) to eliminate floating-point calculation errors.
- Concurrency Protection Policy: Internal inventory reservations, escrow wallet allocations, and cash balance drops execute row-level locking statements (FOR UPDATE) inside native atomic database transactions to completely prevent state mutation collisions (Race Conditions / Overselling).
- Decoupled Language Rule: All database logs, trace configurations, error diagnostic strings, and endpoint feedback templates are preserved strictly in English across all system components.

=============================================================================== 2. DATABASE ARCHITECTURE (SUPABASE PHYSICAL SCHEMAS & ENTITIES)
===============================================================================
The database uses multiple explicit physical schemas for absolute domain isolation:

- "shared" -> System infrastructure.
  - `outbox_events` (id, module, event_name, payload, status, attempts, created_at, processed_at)
  - `saga_processes` (id, order_id, status, current_step, payload, error_log, created_at, updated_at) - stores state machine flow context.

- "users" -> User management profiles and tokens.
  - `users` (id, email, password_hash, name, role, avatar_url, description, password_reset_token, password_reset_expires_at, created_at, updated_at) - stores vendor profiles, shop descriptions, and avatar URLs.
  - `device_tokens` (id, user_id, token, os, created_at) - stores mobile/web push tokens mapped to target operating systems.
  - `user_addresses` (id, user_id, title, postal_code, country, region, city, street, house, flat, formatted_address, is_default, created_at, updated_at) [NEW] - contract-aligned structured addresses mapped directly to the Russian Post adapter.

- "catalog" -> Dynamic categories and products tables tracking vendor ownership.
  - `categories` (id, name, slug, description, parent_id, created_at)
  - `products` (id, vendor_id, category_id, title, slug, description, price, main_image, weight, length, width, height, available_stock, created_at, updated_at) - tracks physical dimensions for logistics and caches exact warehouse availability flags.

- "cart" -> Shopping cart items tracking user selections.

- "orders" -> Orders header metadata and historical point-in-time order items tables.

- "inventory" -> Physical stock levels and locked customer reservation arrays.
  - `inventories` (id, product_id, stock, reserved, created_at, updated_at)

- "billing" -> Escrow balance pools, financial invoices, and transactional audit trails.
  - `invoices` (id, order_id, user_id, amount, status, created_at, updated_at)
  - `transactions` (id, invoice_id, type, amount, gateway, gateway_transaction_id, status, created_at) - tracks platform revenue auditing.
  - `vendor_balances` (id, vendor_id, balance, held_balance, created_at, updated_at) - handles 15% net double-entry balancing escrow pools.
  - `platform_balances` (id, shipping_balance, commission_balance, created_at, updated_at) [NEW] - micro-ledger tracking separated logistics tariffs and dynamic marketplace commission revenue.

- "notifications" -> Sink domain database logs tracking outbound communication dispatches.
  - `notification_logs` (id, user_id, channel, recipient, title, body, status, reference_id, error_message, created_at, sent_at)

=============================================================================== 3. COMPLETE INTEGRATION EVENT MESH MATRIX
===============================================================================

- EMITTING MODULE: users
  - `user.registered` -> notifications: Dispatches welcome layouts templates asynchronously.
  - `user.password_reset_requested` -> notifications: Formats secure frontend clickable redirect links and sends via Gmail SMTP.

- EMITTING MODULE: catalog
  - `catalog.product_created` -> inventory: Intercepted via Redis task stream. Generates a default zero-state stock record inside the inventories table.

- EMITTING MODULE: orders
  - `order.created` -> (Now natively intercepted. Triggers `sagaService.startOrderSaga`) -> cart: Purges consumer items; inventory: Handles stock locks; billing: Issues invoices.
  - `order.status_updated` [MODIFIED Refactored for Platform Settlements]:
    - billing (event-handlers.ts): Intercepts 'delivered' status transitions to trigger micro-transactions. Invokes `billingService.releaseVendorFunds` to move the net 85% payload split from escrow to active vendor balances.
    - billing (event-handlers.ts): Automatically extracts Russian Post metrics from the Saga state payload. Routes the exact `shippingCost` to `platform_balances.shipping_balance` and the remaining 15% marketplace commission revenue directly into `platform_balances.commission_balance`.
  - `order.cancelled` -> (Triggered as system compensation by Saga) -> notifications: logs and transmits alert emails to clients via Gmail SMTP.

- EMITTING MODULE: billing
  - `billing.invoice_paid` -> (Now natively intercepted. Advances step to `PAYMENT_PENDING` and triggers BullMQ task) -> notifications: templates; billing (event-handlers.ts): Triggers the final step 4 worker payload execution, safely routing the 15%-deducted splits to the `vendor_balances.held_balance` pool and confirming the reservation.

- EMITTING MODULE: inventory
  - `inventory.stock_updated` [MODIFIED Refactored for Real-Time Synchronization]:
    - catalog (event-handlers.ts): Intercepts active stock delta changes from the warehouse management layer. Atomically updates `catalog.products.available_stock` in the background, allowing the vitrine to render accurate visual availability without blocking DB performance or invoking heavy table joins.

=============================================================================== 4. PROJECT DIRECTORY STRUCTURE & REFACTORING BREAKDOWN
===============================================================================
/marketplace-backend
├── /drizzle # Local generated SQL migration files
├── docker-compose.yml # Isolated Redis container running with `--appendonly yes` persistence
├── /src
│ ├── /config
│ │ ├── database.ts # Initializes postgres-js driver pool & Drizzle instance ({ prepare: false })
│ │ └── redis.ts # Initializes connection instance for Redis via ioredis ({ maxRetriesPerRequest: null })
│ ├── /shared
│ │ ├── /adapters
│ │ │ ├── /shipping
│ │ │ │ └── pochta.adapter.ts # Resolves real-time shipping tariffs via Russian Post API v2
│ │ │ └── /storage # NEW COMPLETELY ISOLATED CLOUD OBJECT STORAGE FRAMEWORK
│ │ │ ├── storage.interface.ts # Universal S3-compatible cloud engine contract (uploadFile, deleteFile)
│ │ │ ├── supabase.adapter.ts # REST-based implementation using native Node.js Web Fetch API and apikey headers
│ │ │ ├── storage.controller.ts # Validates multipart streams, generates unique UUID filenames, uploads/purges media
│ │ │ └── storage.router.ts # Configures multer memoryStorage (5MB limit), protects endpoints via authenticateJWT
│ │ ├── auth.middleware.ts # Standard JWT validator injecting req.user
│ │ ├── role.middleware.ts # Universal Role-Based Access Control middleware (authorizeRoles)
│ │ ├── logger.ts # Singleton structured wrapper around Pino logger
│ │ ├── event-handlers.ts # Centralized Redis integration events broker handling platform settlements and catalog stock cache sync
│ │ └── event-bus.ts # Core Outbox Event Bus (setInterval 10s polling, FOR UPDATE SKIP LOCKED locks)
│ ├── /modules
│ │ ├── /users # Schema (added user_addresses and device_tokens tables), Service, Controller, Router
│ │ ├── /catalog # Schema (added availableStock field to products table), Service, Controller, Router
│ │ ├── /cart # Schema, Service, Controller, Router (Fully Operational)
│ │ ├── /orders # Schema, Service, Controller, Router. `orders.service.ts` modified: `createOrder` method no longer emits raw eventBus.publish('order.created'), instead calls `sagaService.startOrderSaga` directly.
│ │ ├── /inventory # Schema, Service, Controller, Router. `inventory.events.ts` has all subscription hooks for `order.created` and `order.cancelled` safely commented out/disabled to prevent double execution. Redundant stock update outbox emissions commented out.
│ │ ├── /billing # Schema, Service, Controller, Router. `billing.service.ts` modified: `processInvoicePayment` intercepting method updates invoice status to `paid` inside a transaction, performs a DB select on `sagaProcesses` by `orderId`, updates step to `OrderSagaStep.PAYMENT_PENDING`, and adds confirmation trigger to `orderSagaQueue` with `jobId: sagaId`. Redundant event emissions disabled.
│ │ ├── /notifications # Schema, Service, Controller, Router. `notifications.events.ts` actively subscribes to `orders.order_cancelled` purely to alert clients via email.
│ │ └── /saga # NEW COMPLETELY ISOLATED SAGA TRANSACTIONS ORCHESTRATOR
│ │ ├── saga.schema.ts # Database definitions for table shared.saga_processes
│ │ ├── saga.types.ts # Independent constants (SagaStatus, OrderSagaStep) and strict OrderSagaPayload interface
│ │ ├── saga.queue.ts # BullMQ Queue instance connected to Redis with backoff configurations
│ │ ├── saga.service.ts # Public entry point (`startOrderSaga`) writing to PostgreSQL and pushing trigger to Redis
│ │ └── saga.worker.ts # Background BullMQ worker executing multi-stage orchestration logic (applied 15% marketplace commission calculation)
│ ├── /types
│ │ └── express.d.ts # Request interface extensions
│ └── app.ts # App entry point importing saga.worker, registering Express routers and starting hooks
└── package.json / tsconfig.json / .env / drizzle.config.ts

=============================================================================== 5. GLOBAL HTTP ROUTE MAP
===============================================================================

- [ROUTE 01] POST /api/users/register | Target: usersService.register
- [ROUTE 02] POST /api/users/login | Target: usersService.login
- [ROUTE 03] POST /api/users/forgot-password | Target: usersController.forgotPassword
- [ROUTE 04] POST /api/users/reset-password | Target: usersController.resetPassword
- [ROUTE 05] PATCH /api/users/profile | Middleware: Auth | Target: usersController.updateProfile
- [ROUTE 06] POST /api/users/addresses | Middleware: Auth | Target: usersController.addAddress
- [ROUTE 07] GET /api/users/addresses | Middleware: Auth | Target: usersController.getAddresses
- [ROUTE 08] DELETE /api/users/addresses/:id | Middleware: Auth | Target: usersController.deleteAddress
- [ROUTE 09] POST /api/users/device-tokens | Middleware: Auth | Target: usersController.registerDeviceToken
- [ROUTE 10] POST /api/catalog/categories | Middleware: Auth, Admin | Target: catalogController.createCategory
- [ROUTE 11] GET /api/catalog/categories | Target: catalogController.getAllCategories
- [ROUTE 12] POST /api/catalog/products | Middleware: Auth, Vendor | Target: catalogController.createProduct
- [ROUTE 13] GET /api/catalog/products | Target: catalogController.getAllProducts (Supports page, limit, onlyAvailable)
- [ROUTE 14] POST /api/cart/items | Middleware: Auth | Target: cartController.addItem
- [ROUTE 15] GET /api/cart | Middleware: Auth | Target: cartController.getCart
- [ROUTE 16] DELETE /api/cart/items/:productId | Middleware: Auth | Target: cartController.removeItem
- [ROUTE 17] POST /api/orders/create | Middleware: Auth | Target: ordersController.create
- [ROUTE 18] GET /api/orders | Middleware: Auth | Target: ordersController.getAll
- [ROUTE 19] GET /api/orders/:id | Middleware: Auth | Target: ordersController.getById
- [ROUTE 20] POST /api/orders/:id/cancel | Middleware: Auth | Target: ordersController.cancel
- [ROUTE 21] PATCH /api/orders/:id/status | Middleware: Auth, Admin | Target: ordersController.changeStatus
- [ROUTE 22] GET /api/inventory/product/:productId | Target: inventoryController.getProductStock
- [ROUTE 23] POST /api/inventory/replenish | Middleware: Auth, Vendor/Admin | Target: inventoryController.replenish
- [ROUTE 24] PATCH /api/inventory/adjust | Middleware: Auth, Vendor/Admin | Target: inventoryController.adjustAbsolute
- [ROUTE 25] POST /api/billing/pay | Middleware: Auth | Target: billingController.pay (Triggers processInvoicePayment)
- [ROUTE 26] GET /api/billing/balance | Middleware: Auth, Vendor/Admin | Target: billingController.getVendorBalance
- [ROUTE 27] POST /api/billing/payout | Middleware: Auth, Vendor/Admin | Target: billingController.requestPayout
- [ROUTE 28] POST /api/storage/upload | Middleware: Auth | Target: storageController.upload (Supports ?folder query)
- [ROUTE 29] DELETE /api/storage/delete | Middleware: Auth | Target: storageController.delete
- [ROUTE 30] GET /api/notifications/my | Middleware: Auth | Target: notificationsController.getMyNotifications
- [ROUTE 31] GET /api/notifications/user/:targetUserId | Middleware: Auth, Admin | Target: notificationsController.getUserNotificationsAsAdmin
- [ROUTE 32] GET /health | Target: System standard health monitoring validation
- [ROUTE 33] POST /admin/migrate | Target: Central Drizzle dynamic database migrator loop (Requires X-Admin-Secret)

=============================================================================== 6. CURRENT TRANSACTION FLOWS & SAGA CONTEXT STATE MACHINE IMPLEMENTATION
===============================================================================
The background worker `saga.worker.ts` reads the current process status from the database layer to safely route execution flows under Strict Domain Isolation:

- Step 1 (reserve_stock):
  - Executed inside a single atomic Drizzle transaction context block directly in `saga.worker.ts`.
  - It iterates through `payload.items`, executes row-level `FOR UPDATE` locks on the `inventories` schema records.
  - Manually runs delta verification (`stock - reserved < requested`), safely increments reservation pools, and writes changes.
  - On lack of stock: catches error, moves saga to `failed`/`cancelled`, dumps message into `error_log`, and dispatches an asynchronous `orders.cancel_order_command` command over Redis to clear the system state.

- Step 2 (issue_invoice):
  - Dynamically passes structured physical dimensions (weight, length, width, height, fragile flags) to the Russian Post adapter (`generatePochtaRuUrl`).
  - Executes a background `fetch` to the official Russian Post API (`tariff.pochta.ru/v2`) with strict parameter mapping (`postmark`, `service`, `pack`, `return`) to resolve real-time shipping costs based on the contract-aligned address parameters (`postalCode`, `flat`).
  - Automatically injects shipping costs into the total transaction value (`totalPrice + shippingCost`).
  - Calculates multi-vendor financial splits by applying a default 15% marketplace commission (1500 basis points) on the items' baseline price, with fallback capability for product-level dynamic overrides (`item.commissionRate`).
  - Dispatches an asynchronous `billing.create_invoice_command` command over the Redis EventBus to split and persist the document, storing only the net vendor shares (85%) in `vendorInvoiceSplits`.
  - Stores calculated financial metrics back into the JSONB context object, updates the saga step to `OrderSagaStep.PAYMENT_PENDING`, and halts.

- Step 3 (payment_pending):
  - Serves as the idle state awaiting customer checkout interaction.
  - Reactivated when `POST /api/billing/invoices/pay` updates the invoice status to `paid`.
  - The decoupled billing service natively publishes a `billing.invoice_paid` event directly into the fast-track Redis EventBus.
  - The global asynchronous coordinator `event-handlers.ts` intercepts the event, fetches the associated process state, updates the step to `PAYMENT_PENDING`, and pushes the task token back into BullMQ.

- Step 4 (confirmed):
  - Worker wakes up on confirmation payload, detects `currentStep === OrderSagaStep.PAYMENT_PENDING`.
  - Dispatches decoupled command streams (`inventory.confirm_reservation_command`, `billing.hold_vendor_funds_command`, `orders.update_status_command`) via the Redis infrastructure.
  - Microservices execute isolated transactions to process hard stock deductions, balance vendor escrow metrics (`held_balance`), and set the permanent `paid` order state.
  - Switches saga process status to `completed` / `confirmed`.

- Step 5 (escrow*release*&\_platform_settlement) [ADDITION]:
  - Triggered out-of-band when a parcel changes its state to `delivered`. The coordinator `event-handlers.ts` intercepts the global `order.status_updated` event.
  - It reads the underlying invoice splits to execute `billingService.releaseVendorFunds`, moving the net earnings (85%) from `held_balance` directly to the vendor's active, withdrawable `balance`.
  - To prevent general-pool mixing, it reads the original Saga process payload to extract the exact Russian Post `shippingCost`.
  - It atomically funnels the logistics fee into `platform_balances.shipping_balance` via `releasePlatformShippingFunds`, and dynamically calculates the delta margin (`invoice.amount - shippingCost - totalVendorSplits`), routing the exact 15% marketplace revenue directly into `platform_balances.commission_balance` via `releasePlatformCommissionFunds`.

=============================================================================== 7. STATE OF THE ROADMAP & CURRENT STATUS
===============================================================================

- Stock Protection Layer: Fully Operational. High-concurrency tests in Postman against a depleted or fully locked stock pool successfully trigger the transaction block error, causing the orchestrator to dump fault logs into `shared.saga_processes.error_log`, automatically rollback execution, and accurately transition the order status to `cancelled`.
- Logistics & Shipping Layer: Fully Operational. Dynamic integration with the Russian Post API securely parses shipping tariffs in background threads, enforcing 100% financial precision across distributed multi-vendor invoice splits.
- Automated Marketplace Monetization: Fully Operational. Real-time split auditing securely routes 15% dynamic commission fees and postal tariffs to isolated platform ledger accounts (`platform_balances`), allowing vendors to instantly withdraw accessible funds through a thread-safe `POST /api/billing/payout` pattern backed by an asynchronous YooKassa Sandbox gateway rollback compensation engine.
- Real-Time Showcase Synchronizer: Fully Operational. A decoupled subscriber listens for `inventory.stock_updated` streams to instantly synchronize `catalog.products.available_stock` in the background. The consumer vitrine completely bypasses heavy DB table-joins, using single-index pagination query filters (`page`, `limit`, `onlyAvailable=true`) with zero performance trade-offs.
- Cloud Object Storage Framework: Fully Operational. Upload and deletion workflows are fully decoupled from domain layers using an abstract `IStorageAdapter` bridge. Multer buffers file payload streams straight to an automated `marketplace` public bucket (hard-limited to 5MB, strictly enforcing image-only MIME types) via high-performance REST endpoints (`/api/storage/upload`, `/api/storage/delete`), completely mitigating provider lock-in and pre-allocating effortless migration routes to S3-compatible alternatives like Cloud.ru or Yandex Cloud.
- Pipeline State: The entire decoupled event & command transport layer is migrated to a high-performance Redis Message Broker (`shared-integration-events-queue`). Local catch suppresses are entirely eliminated, pushing runtime exceptions up to the BullMQ supervisor level to trigger automated, exponential retry back-offs. All type definitions compile with zero warnings or errors.
- Next Step: We are ready to continue with testing or developing the next feature on our roadmap.

Confirm that you have understood the full codebase architecture, directory nodes, database parameters, and the active architectural blocker, and ask me how we should proceed.
