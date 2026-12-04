const express = require("express");
const router = express.Router();
const penawaranController = require("../controllers/penawaranController");
const auth = require("../middleware/auth");

// Master routes first (more specific)
router.get(
  "/penaworan/master/nomor",
  penawaranController.getMasterPenawaranNomor,
);
router.get(
  "/penaworan/master/permintaan-harga",
  auth,
  penawaranController.getMasterPermintaanHargaForPenawaran,
);
router.get(
  "/penaworan/master/perusahaan",
  auth,
  penawaranController.getMasterPerusahaan,
);
router.get(
  "/penaworan/master/customer",
  auth,
  penawaranController.getMasterCustomer,
);
router.get(
  "/penaworan/master/sales",
  auth,
  penawaranController.getMasterSales,
);
router.get(
  "/penaworan/master/batal",
  auth,
  penawaranController.getMasterPenawaranBatal,
);
router.get(
  "/penaworan/master/confirm",
  auth,
  penawaranController.getMasterPenawaranConfirm,
);

// List
router.get("/penaworan", auth, penawaranController.getPenawaranList);

// Detail (supports nomor containing slashes, e.g. 01132/JA/2026)
router.get("^/penaworan/(.+)$", auth, penawaranController.getPenaworanDetail);

// Create
router.post("/penaworan", auth, penawaranController.createPenawaran);

// Update
router.put("^/penaworan/(.+)$", auth, penawaranController.updatePenawaran);

// Update status
router.put(
  "^/penaworan/(.+)/status$",
  auth,
  penawaranController.updatePenawaranStatusDetail,
);

// Approval request
router.post(
  "^/penaworan/(.+)/pengajuan-perubahan$",
  auth,
  penawaranController.requestApprovalPerubahan,
);

// Approve
router.post(
  "^/penaworan/(.+)/approve$",
  auth,
  penawaranController.approvePenawaran,
);

// Activity logs
router.get(
  "^/penaworan/(.+)/activity-logs$",
  auth,
  penawaranController.getPenawaranActivityLogs,
);

module.exports = router;
