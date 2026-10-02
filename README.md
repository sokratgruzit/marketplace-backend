📋 MARKETPLACE BACKEND CORE SPECIFICATION
🚀 Hybrid Transactional Saga-Orchestrator Monolith
💻 SENIOR BACKEND DEVELOPER CONTEXT
Act as a Senior Backend Developer. I am pasting the complete context, architecture, domain isolation parameters, and full codebase status of a Node.js marketplace monolith we have been building step-by-step and recently refactored into a Hybrid Transactional Saga-Orchestrator pattern. Analyze this snapshot to seamlessly continue the development from this exact point. Do not refactor existing structures unless explicitly asked.

1. 🛠️ TECH STACK, POLICIES & CORE ARCHITECTURAL PATTERNS
   • Runtime Engine
   • Node.js utilizing native ESM modules ("type": "module" in package.json).
   • Language Layer
   • TypeScript operating strictly under standard guidelines. Compiler configurations: "moduleResolution": "Bundler", "target": "ES2022".
   • Web Framework
   • Express.js configured strictly for high-performance JSON API routing via asynchronous endpoints.
   • Database & Database Drivers
   • Supabase (PostgreSQL) interfaced through Drizzle ORM using the standalone postgres-js client pool.
   • Configuration Rule: Engine properties utilize { prepare: false } parameters to protect connection pool stability during high-throughput transactional session pooling.
   • Distributed Task Engine
   • Redis (version 7.2-alpine) running inside Docker isolation, routing via core port 6379. Persistence strategy enforces strict recovery using the --appendonly yes configuration layer.
   • Task Queue & Pipeline Supervisor
   • BullMQ paired with ioredis layers inside the system application structure. Configured strictly with { concurrency: 1 } guarantees to preserve strict sequential FIFO queue orchestration across distributed steps.
   • Architectural Model (Hybrid Transactional Saga)
   • The platform isolates complex operations inside a stateful Saga Orchestrator Pattern to ensure strict eventual consistency across multiple steps (Checkout/Payment workflow loops).
   • Reliability Mechanism: Every processing block writes atomic workflow milestones into the central shared.saga_processes table inside native module transactions.
   • Performance Mechanism: Following active database transaction commits, services submit an asynchronous event index (Saga UUID token) down to Redis/BullMQ nodes. This awakens background processors with zero runtime latency while completely neutralizing dangerous raw HTTP race conditions.
   • Module Isolation (Strict System Constraints)
   • The solution enforces rigid domain boundaries as a Modular Monolith. Codebase domains (users, catalog, cart, orders, billing, inventory, notifications, saga) maintain isolation on code directories and relational database levels.
   • Data Consistency Policy: Modules NEVER reference structural entities or foreign data tables across direct import borders. Shared records bridge domains solely through flat type bindings (e.g., standard vendor_id or product_id columns declared as flat UUID formats with zero structural foreign key chains). Inter-module interactions occur strictly via explicit system command adapters governed by the Saga manager.
   • Financial Precision Policy
   • Every entry monitoring user balances, item catalogs, structural price parameters, and micro-ledgers handles financial values purely as solid Integers mapping fractional values (cents/kopecks). The structure bans floating-point definitions to ensure absolute data precision.
   • Concurrency Collision Shielding
   • State changes handling dynamic stock changes, safe escrow updates, or active ledger deductions implement rigid row-level database table locks (FOR UPDATE) wrapped in atomic system operations to block race condition variables or inventory leakage.
   • System Language Decoupling
   • All system infrastructure elements (including exceptions, profiling statements, metrics trackers, data definitions, and technical endpoint replies) are developed purely in English.
2. 🗄️ DATABASE ARCHITECTURE (SUPABASE PHYSICAL SCHEMAS & ENTITIES)
   The multi-tenant system builds separate namespace schemas to prevent structural entity coupling:
   🌐 Schema: shared — System Infrastructure Components
   • outbox_events ➔ Tracks event records for eventual consistent publication loops.
   • id | module | event_name | payload | status | attempts | created_at | processed_at
   • saga_processes ➔ Central tracking state engine monitoring active workflows.
   • id | order_id | status | current_step | payload | error_log | created_at | updated_at
   👥 Schema: users — Authentication & Profile Entities
   • users ➔ Profile records tracking platform participants and vendor configurations.
   • id | email | password_hash | name | role | avatar_url | description | password_reset_token | password_reset_expires_at | created_at | updated_at
   • device_tokens ➔ Mobile and desktop push endpoints indexed by operating environment tags.
   • id | user_id | token | os | created_at
   • user_addresses ➔ [NEW] Highly structured localized user addresses built for direct mapping with official parcel handlers.
   • id | user_id | title | postal_code | country | region | city | street | house | flat | formatted_address | is_default | created_at | updated_at
   📦 Schema: catalog — Product Matrix Data
   • categories ➔ Structural hierarchy nodes maintaining taxonomies.
   • id | name | slug | description | parent_id | created_at
   • products ➔ Store inventories recording spatial indicators and cached inventory indicators.
   • id | vendor_id | category_id | title | slug | description | price | main_image | weight | length | width | height | available_stock | created_at | updated_at
   🛒 Schema: cart — Live Session Caching
   • (Maintains modular database entities monitoring real-time active customer checkout selection caches)
   📋 Schema: orders — Historical Record Data
   • (Preserves structural metadata headers alongside point-in-time snapshot snapshots of captured customer sales operations)
   🏭 Schema: inventory — Warehouse Tracking Pools
   • inventories ➔ Real-time balance charts containing current quantity counts alongside isolated transaction hold levels.
   • id | product_id | stock | reserved | created_at | updated_at
   💳 Schema: billing — Multi-Tier Financial Ledgers
   • invoices ➔ Explicit billing items mapping purchase tokens to current validation milestones.
   • id | order_id | user_id | amount | status | created_at | updated_at
   • transactions ➔ Transaction logs auditing target banking configurations.
   • id | invoice_id | type | amount | gateway | gateway_transaction_id | status | created_at
   • vendor_balances ➔ Main settlement nodes handling double-entry calculations for escrow allocations.
   • id | vendor_id | balance | held_balance | created_at | updated_at
   • platform_balances ➔ [NEW] Highly isolated micro-ledgers splitting delivery tariffs from core commission splits.
   • id | shipping_balance | commission_balance | created_at | updated_at
   🔔 Schema: notifications — Communication Target Sinks
   • notification_logs ➔ Central diagnostics keeping track of transmission dispatches.
   • id | user_id | channel | recipient | title | body | status | reference_id | error_message | created_at | sent_at
3. 🔄 COMPLETE INTEGRATION EVENT MESH MATRIX
   [ users module ] ────► user.registered ───────────────► [ notifications module ]
   ────► user.password_reset_requested ─► [ notifications module ]

[ catalog module ] ──► catalog.product_created ───────► [ inventory module ]

[ orders module ] ───► order.created ─────────────────► [ sagaService.startOrderSaga ]
├─► [ cart ] (Purge items)
├─► [ inventory ] (Stock locks)
└─► [ billing ] (Invoices)
───► order.status_updated ('delivered')
├─► Release net 85% payload split
├─► Route shippingCost to platform
└─► Route 15% commission to platform
───► order.cancelled (Saga Compensation)
└─► [ notifications ] (Alert emails)

[ billing module ] ──► billing.invoice_paid ──────────► [ event-handlers.ts ]
└─► Advance step & trigger BullMQ

[ inventory mdle ] ──► inventory.stock*updated ───────► [ catalog event-handler ]
└─► Sync catalog.products.available_stock
• EMITTING MODULE: users
• user.registered ➔ notifications: Asynchronously fires onboarding templates.
• user.password_reset_requested ➔ notifications: Compiles token verification routes sent via Google SMTP pipelines.
• EMITTING MODULE: catalog
• catalog.product_created ➔ inventory: Captured via continuous stream workers. Spawns zeroed volume allocations inside target inventory mappings.
• EMITTING MODULE: orders
• order.created ➔ (Natively intercepted. Spawns sagaService.startOrderSaga) ➔ cart: Clears user cart arrays; inventory: Sets volume locks; billing: Compiles invoice documents.
• order.status_updated [MODIFIED Refactored for Platform Settlements]:
• billing (event-handlers.ts): Listens for 'delivered' transitions to perform transactional ledger splits. Executes billingService.releaseVendorFunds to route net earnings (85% share) away from escrow right into vendor active balances.
• billing (event-handlers.ts): Automatically reads the active transaction state to parse carrier data. Routes the exact shippingCost to platform_balances.shipping_balance while transferring the 15% platform split straight to platform_balances.commission_balance.
• order.cancelled ➔ (Invoked by Saga correction mechanisms) ➔ notifications: Files system failure traces and dispatches notifications via Google SMTP frameworks.
• EMITTING MODULE: billing
• billing.invoice_paid ➔ (Natively intercepted. Sets active milestone to PAYMENT_PENDING and schedules a BullMQ pipeline job) ➔ notifications: Distributes tracking receipts; billing (event-handlers.ts): Directs the final stage processing worker to transfer the 15%-deducted balance shares into vendor_balances.held_balance accounts to secure structural updates.
• EMITTING MODULE: inventory
• inventory.stock_updated [MODIFIED Refactored for Real-Time Synchronization]:
• catalog (event-handlers.ts): Listens for adjustments sent down by distribution centers. Synchronizes values inside catalog.products.available_stock asynchronously, providing fast reading layers for frontend consumers without table-join latency or lock delays. 4. 📁 PROJECT DIRECTORY STRUCTURE & REFACTORING BREAKDOWN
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
│ │ │ ├── storage.controller.ts# Validates multipart streams, generates unique UUID filenames, uploads/purges media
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
└── package.json / tsconfig.json / .env / drizzle.config.ts 5. 🗺️ GLOBAL HTTP ROUTE MAP
Route ID Method Endpoint Pathway Target Controller / Action Handler Security / Middleware
[ROUTE 01] POST /api/users/register usersService.register Public
[ROUTE 02] POST /api/users/login usersService.login Public
[ROUTE 03] POST /api/users/forgot-password usersController.forgotPassword Public
[ROUTE 04] POST /api/users/reset-password usersController.resetPassword Public
[ROUTE 05] PATCH /api/users/profile usersController.updateProfile Auth
[ROUTE 06] POST /api/users/addresses usersController.addAddress Auth
[ROUTE 07] GET /api/users/addresses usersController.getAddresses Auth
[ROUTE 08] DELETE /api/users/addresses/:id usersController.deleteAddress Auth
[ROUTE 09] POST /api/users/device-tokens usersController.registerDeviceToken Auth
[ROUTE 10] POST /api/catalog/categories catalogController.createCategory Auth, Admin
[ROUTE 11] GET /api/catalog/categories catalogController.getAllCategories Public
[ROUTE 12] POST /api/catalog/products catalogController.createProduct Auth, Vendor
[ROUTE 13] GET /api/catalog/products catalogController.getAllProducts Public (Filters: page, limit, onlyAvailable)
[ROUTE 14] POST /api/cart/items cartController.addItem Auth
[ROUTE 15] GET /api/cart cartController.getCart Auth
[ROUTE 16] DELETE /api/cart/items/:productId cartController.removeItem Auth
[ROUTE 17] POST /api/orders/create ordersController.create Auth
[ROUTE 18] GET /api/orders ordersController.getAll Auth
[ROUTE 19] GET /api/orders/:id ordersController.getById Auth
[ROUTE 20] POST /api/orders/:id/cancel ordersController.cancel Auth
[ROUTE 21] PATCH /api/orders/:id/status ordersController.changeStatus Auth, Admin
[ROUTE 22] GET /api/inventory/product/:productId inventoryController.getProductStock Public
[ROUTE 23] POST /api/inventory/replenish inventoryController.replenish Auth, Vendor / Admin
[ROUTE 24] PATCH /api/inventory/adjust inventoryController.adjustAbsolute Auth, Vendor / Admin
[ROUTE 25] POST /api/billing/pay billingController.pay (Triggers processInvoicePayment) Auth
[ROUTE 26] GET /api/billing/balance billingController.getVendorBalance Auth, Vendor / Admin
[ROUTE 27] POST /api/billing/payout billingController.requestPayout Auth, Vendor / Admin
[ROUTE 28] POST /api/storage/upload storageController.upload Auth (Query param: ?folder)
[ROUTE 29] DELETE /api/storage/delete storageController.delete Auth
[ROUTE 30] GET /api/notifications/my notificationsController.getMyNotifications Auth
[ROUTE 31] GET /api/notifications/user/:targetUserId notificationsController.getUserNotificationsAsAdmin Auth, Admin
[ROUTE 32] GET /health System standard health monitoring validation Public
[ROUTE 33] POST /admin/migrate Central Drizzle dynamic database migrator loop Security: X-Admin-Secret 6. ⚙️ CURRENT TRANSACTION FLOWS & SAGA CONTEXT STATE MACHINE IMPLEMENTATION
The background worker task loop saga.worker.ts checks the status data saved in the data layers to direct execution chains while protecting modularity limits:
• Step 1 — reserve_stock
• Executes inside an atomic Drizzle database transaction directly managed within the runtime engine of saga.worker.ts.
• Iterates across elements listed inside the payload.items parameters, issuing specific row locks (FOR UPDATE) on matching inventories domain tables.
• Validates limits (stock - reserved < requested), modifies system allocations, and commits data updates.
• Fault Handling: If resources are insufficient, the task catches the exception, updates the transaction status fields to failed/cancelled, stores diagnostic stack strings inside the error_log database column, and routes an isolated orders.cancel_order_command down the Redis layer to clean up global states.
• Step 2 — issue_invoice
• Extracts physical object properties (weight indicators, depth measurements, length dimensions, width limits, and fragile indicator checkboxes) to feed structural variables directly into the local parcel processing tool (generatePochtaRuUrl).
• Issues an async pipeline network call to the official Russian Post endpoint API (tariff.pochta.ru/v2) applying explicit parameter mapping mappings (postmark, service, pack, return) to determine shipping fees using client parameters (postalCode, flat).
• Adds calculated delivery charges right into the total invoice price definitions (totalPrice + shippingCost).
• Calculates distribution shares by checking for vendor overrides (item.commissionRate) or reverting to the system fallback baseline parameter of a standard 15% marketplace commission fee (1500 basis points).
• Publishes a billing.create_invoice_command token via the Redis routing channel to write financial items, keeping the 85% vendor profit split tracked safely inside the vendorInvoiceSplits schema column parameters.
• Saves compiled calculations into the JSONB data context property field, advances processing status to OrderSagaStep.PAYMENT_PENDING, and updates execution threads.
• Step 3 — payment_pending
• Maintains an idle status monitoring state definitions while waiting for user interaction.
• Wakes up when a call hit against POST /api/billing/invoices/pay changes the record tracking variables to a status value of paid.
• The billing sub-service emits a standard billing.invoice_paid notice into the fast event routing loop.
• The microservice engine event controller (event-handlers.ts) catches the record, retrieves the tracking payload data, changes the step value back to PAYMENT_PENDING, and schedules a token back to BullMQ instances.
• Step 4 — confirmed
• Background engines activate when receiving data tokens, identifying the presence of the currentStep === OrderSagaStep.PAYMENT_PENDING conditional flag.
• Dispatches specialized sub-commands (inventory.confirm_reservation_command, billing.hold_vendor_funds_command, orders.update_status_command) down across isolated application nodes using Redis pipelines.
• Decoupled applications open separate transaction loops to deduct product quantities, move vendor shares into escrow holding accounts (held_balance), and mark the target order record permanently as paid.
• Saves the main workflow transaction profile status fields to completed / confirmed.
• Step 5 — escrow_release*&\_platform_settlement [ADDITION]
• Fires asynchronously outside primary workflows when a parcel transitions its internal tracking values to a status value of delivered. The global management router (event-handlers.ts) listens for the underlying order.status_updated message broadcast.
• Reviews data variables to spin up billingService.releaseVendorFunds, moving transaction balances (the net 85% share) out of held_balance categories straight to available vendor accounts (balance).
• To safeguard platform accounting, it inspects the initial setup data properties inside the context data column to pull the precise delivery invoice fee (shippingCost).
• Applies an atomic operation to route delivery funds right into platform_balances.shipping_balance via releasePlatformShippingFunds, checks net metrics (invoice.amount - shippingCost - totalVendorSplits), and channels the exact 15% marketplace revenue directly to platform_balances.commission_balance using releasePlatformCommissionFunds. 7. 🗺️ STATE OF THE ROADMAP & CURRENT STATUS
• 🟢 Stock Protection Layer
• Status: Fully Operational. Automated performance testing matrices against depleted inventories cleanly return expected transaction block failures. The task director stores diagnostic statements into shared.saga_processes.error_log, rolls back system updates, and resets customer order records cleanly to a status value of cancelled.
• 🟢 Logistics & Shipping Layer
• Status: Fully Operational. Custom background integration components successfully capture accurate shipping estimates from external API providers, ensuring strict financial precision tracking during multi-vendor invoice distributions.
• 🟢 Automated Marketplace Monetization
• Status: Fully Operational. Real-time split tracking processes route commission and shipping balances to protected account categories (platform_balances). This lets vendors submit payment withdrawals through the POST /api/billing/payout path, backed by automated rollback capabilities managed via an asynchronous YooKassa Sandbox gateway engine.
• 🟢 Real-Time Showcase Synchronizer
• Status: Fully Operational. An event tracking client reads inventory.stock_updated streams to sync target metrics directly into catalog.products.available_stock asynchronously. This allows client views to query records using single-index pagination query filters (page, limit, onlyAvailable=true) with zero performance trade-offs.
• 🟢 Cloud Object Storage Framework
• Status: Fully Operational. Assets processing pipelines are isolated from backend system applications through a standalone IStorageAdapter contract layout. Multer libraries stream files directly into an automated marketplace file space bucket (capped at 5MB limits, checking for valid image MIME paths) via performance-optimized routing paths (/api/storage/upload, /api/storage/delete), mitigating provider lock-in and pre-allocating effortless migration routes to alternative providers.
• 🟢 Pipeline Performance Status
• Status: Fully Operational. Communication components migrate message routing pipelines right down into an enterprise Redis setup (shared-integration-events-queue). Local catch suppresses are entirely eliminated, pushing runtime exceptions up to the BullMQ supervisor level to trigger automated, exponential retry back-offs. All type definitions compile with zero warnings or errors.
• ⏭️ Next Step
• Status: Ready. System structures are ready to implement new application components or expand structural automated checks.
