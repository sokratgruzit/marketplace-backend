import { Router } from 'express';
import { inventoryController } from './inventory.controller';
import { authenticateJWT } from '../../shared/auth.middleware';
import { authorizeRoles } from '../../shared/role.middleware';

const router = Router();

// Public endpoint: Allow anyone (guests/customers) to check product stock availability
router.get('/product/:productId', inventoryController.getProductStock);

// Vendor/Admin endpoint: Relative stock replenishment (+ amount)
router.post('/replenish', authenticateJWT, authorizeRoles(['vendor', 'admin']), inventoryController.replenish);

// Vendor/Admin endpoint: Absolute stock audit override (exact quantity adjustment)
router.patch('/adjust', authenticateJWT, authorizeRoles(['vendor', 'admin']), inventoryController.adjustAbsolute);

export const inventoryRouter = router;
