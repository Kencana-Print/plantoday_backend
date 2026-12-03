const express = require("express");
const router = express.Router();
const auth = require("../middleware/auth");
const lookupController = require("../controllers/lookupController");

// Master lookups (MAP & SO)
router.get("/perusahaan", auth, lookupController.getPerusahaan);
router.get("/customer", auth, lookupController.searchCustomer);
router.get("/sales", auth, lookupController.getSales);
router.get("/divisi", auth, lookupController.getDivisi);
router.get("/jenis-order", auth, lookupController.searchJenisOrder);
router.get("/cabang-pabrik", auth, lookupController.getCabangPabrik);
router.get("/workshop", auth, lookupController.getWorkshops);
router.get("/kepentingan-spk", auth, lookupController.getKepentinganSpk);
router.get("/ket-po", auth, lookupController.getKetPo);

// Transaction modal search lookups (MAP & SO)
router.get("/minta-harga", auth, lookupController.searchMintaHarga);
router.get("/penawaran", auth, lookupController.searchPenawaran);
router.get("/penawaran-detail", auth, lookupController.searchPenawaranDetail);
router.get("/spk-produksi", auth, lookupController.searchSpkProduksi);
router.get("/map-garmen", auth, lookupController.searchMapGarmen);
router.get("/map-garmen/validate/:nomor", auth, lookupController.validateMapGarmen);
router.get("/spk", auth, lookupController.searchSpk);
router.get("/mppb", auth, lookupController.searchMppb);
router.get("/sj-memo", auth, lookupController.searchSjMemo);
router.get("/sj-memo-map-list", auth, lookupController.getSjMemoMapList);
router.get("/sj-memo-by-map", auth, lookupController.findSjMemoByMap);
router.get("/inv-dc", auth, lookupController.searchInvDc);
router.get("/so-kaosan", auth, lookupController.searchSoKaosan);
router.get("/history-alokasi", auth, lookupController.getHistoryAlokasi);
router.get("/setoran-pembayaran", auth, lookupController.getSetoranPembayaranLookup);

module.exports = router;
