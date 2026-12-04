const express = require("express");
const router = express.Router();
const penawaranController = require("../controllers/penawaranController");
const auth = require("../middleware/auth");

// Master routes first (more specific)
router.get("/penawaran/master/nomor", penawaranController.getMasterPenawaranNomor);
router.get("/penawaran/master/permintaan-harga", auth, penawaranController.getMasterPermintaanHargaForPenawaran);
router.get("/penawaran/master/perusahaan", auth, penawaranController.getMasterPerusahaan);
router.get("/penawaran/master/customer", auth, penawaranController.getMasterCustomer);
router.get("/penawaran/master/sales", auth, penawaranController.getMasterSales);
router.get("/penawaran/master/batal", auth, penawaranController.getMasterPenawaranBatal);
router.get("/penawaran/master/confirm", auth, penawaranController.getMasterPenawaranConfirm);

// List
router.get("/penawaran", auth, penawaranController.getPenawaranList);

// Detail (supports nomor containing slashes, e.g. 01132/JA/2026) {*nomor} captures all segments
router.get("/penawaran/{*nomor}", auth, penawaranController.getPenawaranDetail);

// Create
router.post("/penawaran", auth, penawaranController.createPenawaran);

// Update
router.put("/penawaran/{*nomor}", auth, penawaranController.updatePenawaran);

// Update status
router.put("/penawaran/{*nomor}/status", auth, penawaranController.updatePenawaranStatusDetail);

// Approval request
router.post("/penawaran/{*nomor}/pengajuan-perubahan", auth, penawaranController.requestApprovalPerubahan);

// Approve
router.post("/penawaran/{*nomor}/approve", auth, penawaranController.approvePenawaran);

// Activity logs
router.get("/penawaran/{*nomor}/activity-logs", auth, penawaranController.getPenawaranActivityLogs);

module.exports = router;