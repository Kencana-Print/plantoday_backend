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

// Create
router.post("/penawaran", auth, penawaranController.createPenawaran);

// Nomor penawaran mengandung slash (01132/JA/2026), jadi dipakai wildcard.
// Rute dengan akhiran HARUS di atas rute wildcard polos, kalau tidak akan tertelan.
router.get("/penawaran/*nomor/activity-logs", auth, penawaranController.getPenawaranActivityLogs);
router.put("/penawaran/*nomor/status", auth, penawaranController.updatePenawaranStatusDetail);
router.post("/penawaran/*nomor/pengajuan-perubahan", auth, penawaranController.requestApprovalPerubahan);
router.post("/penawaran/*nomor/approve", auth, penawaranController.approvePenawaran);

router.get("/penawaran/*nomor", auth, penawaranController.getPenawaranDetail);
router.put("/penawaran/*nomor", auth, penawaranController.updatePenawaran);

module.exports = router;
