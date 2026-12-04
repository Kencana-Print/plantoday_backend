const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const db = require("../config/dbPenawaran");
const { getPublicImageDir } = require("../middleware/smartImageMiddleware");
const { buildImageUrl, assertSafeSegment } = require("../utils/signedImage");
const { checkPlafonSo, hitungNilaiOrder } = require("../utils/plafonHelper");
const { assertDocumentEditable } = require("../utils/documentEditGuard");

// --- MAPPING FIELD FRONTEND <-> BACKEND ---
// Kontrak payload frontend menggunakan prefix spk_*, sedangkan kolom fisik tsalesorder menggunakan so_*.
const mapSoHeaderRow = (row) => {
    if (!row) return row;
    const out = {};
    for (const [key, val] of Object.entries(row)) {
        out[key.startsWith("so_") ? "spk_" + key.slice(3) : key] = val;
    }
    return out;
};

const mapSpkHeaderToSo = (header) => {
    const out = {};
    for (const [key, val] of Object.entries(header)) {
        out[key.startsWith("spk_") ? "so_" + key.slice(4) : key] = val;
    }
    return out;
};

const HEADER_EXTRA_FIELDS = [
    "kepentingan_acc",
    "ketpo_acc",
    "pin_customer",
    "Customer",
    "Sales",
    "JenisOrder",
    "NamaPerusahaan",
    "CustKaosanNama",
    "isCmoChecked",
    "jmlmppb",
    "jmlinvdc",
    "mkb",
    "dtmkb",
    "spk_iscetak",
    "spk_isupdate",
    "MainImageBlob",
    "MainImageName",
    "PdNomor",
    "PdPath",
    "LhkList",
    "LhkDetail",
    "spk_lhk_nomor",
    "isSalesOrder",
    "isLegacy",
    "bahanOtomatis",
    "HasSpkPpic",
    "SpkPpic",
    "SpkPpicClose",
    "Ngedit",
    "HasApprovedUbah",
    "IsInvoiced",
    "HasApprovedInvoice",
    "nopo_acc",
];

const cleanHeader = (h) => {
    const result = { ...h };
    HEADER_EXTRA_FIELDS.forEach((f) => delete result[f]);
    return result;
};

const JO_NON_BAHAN_OTOMATIS = ["BR", "DP", "KS", "PL", "SB", "SD", "TG", "PM"];
const isJoNonBahanOtomatis = (divisi, joKode) =>
    String(divisi).charAt(0) === "3" &&
    JO_NON_BAHAN_OTOMATIS.includes(String(joKode || "").toUpperCase().trim());

const KOMITMEN_KIRIM_CABANG = ["P01", "P02", "P04", "P05"];

// --- TUTUP BUKU HELPER ---
const getTanggalTutupBuku = async () => {
    try {
        const query = `SELECT tgl_close FROM tversi WHERE aplikasi = "MANKSI" LIMIT 1`;
        const [rows] = await db.query(query);
        let ztglclose = 0;
        if (rows.length > 0 && rows[0].tgl_close) {
            ztglclose = parseInt(rows[0].tgl_close, 10);
        }
        const today = new Date();
        let zDay = today.getDate();
        let zMonth = today.getMonth() + 1;
        let zYear = today.getFullYear();
        if (zDay <= ztglclose) {
            if (zMonth === 1) {
                zMonth = 12;
                zYear = zYear - 1;
            } else {
                zMonth = zMonth - 1;
            }
        }
        return new Date(zYear, zMonth - 1, 1);
    } catch (_) {
        return new Date(2000, 0, 1);
    }
};

const resolveSoLocation = async (nomor) => {
    const [rows] = await db.query(
        `SELECT 'new' AS src FROM tsalesorder WHERE so_nomor = ?
         UNION ALL
         SELECT 'legacy' AS src FROM tspk WHERE spk_nomor = ? AND spk_is_so = 1
         LIMIT 1`,
        [nomor, nomor],
    );
    return rows[0]?.src || null;
};

// --- GENERATE NOMOR SO ---
const generateNomor = async (conn, perushKode, joKode) => {
    const prefix = `SO-${perushKode}-${joKode}-`;
    const [rows] = await conn.query(
        `SELECT IFNULL(MAX(CAST(SUBSTR(so_nomor, ?, 6) AS UNSIGNED)), 0) AS jumlah
         FROM tsalesorder
         WHERE so_perush_kode = ? AND so_jo_kode = ? AND so_nomor LIKE ?
         FOR UPDATE`,
        [prefix.length + 1, perushKode, joKode, `${prefix}%`],
    );
    const nextVal = Number(rows[0]?.jumlah || 0) + 1;
    return `${prefix}${String(nextVal).padStart(6, "0")}`;
};

// --- SPK PPIC TURUNAN & APPROVAL HELPERS ---
const getPpicTurunanInfo = async (conn, nomor) => {
    const runner = conn || db;
    const [ppicRows] = await runner.query(
        `SELECT spk_nomor, spk_close FROM tspk WHERE spk_so_ref = ? AND spk_is_so = 0 LIMIT 1`,
        [nomor],
    );
    const ppic = ppicRows[0] || null;

    const [pin5Rows] = await runner.query(
        `SELECT p1.pin_urut, p1.pin_acc, p1.pin_dipakai
         FROM tspk_pin5 p1
         INNER JOIN (
             SELECT pin_nomor, MAX(pin_urut) AS max_urut
             FROM tspk_pin5
             WHERE pin_trs = "SO" AND pin_jenis != "NOPO"
             GROUP BY pin_nomor
         ) p2 ON p2.pin_nomor = p1.pin_nomor AND p2.max_urut = p1.pin_urut
         WHERE p1.pin_trs = "SO" AND p1.pin_jenis != "NOPO" AND p1.pin_nomor = ?`,
        [nomor],
    );
    let ngedit = "";
    let urutPin = 0;
    if (pin5Rows.length > 0) {
        const p = pin5Rows[0];
        urutPin = p.pin_urut || 0;
        if (p.pin_acc === "" && p.pin_dipakai === "") ngedit = "WAIT";
        else if (p.pin_acc === "Y" && p.pin_dipakai === "") ngedit = "ACC";
        else if (p.pin_acc === "N") ngedit = "TOLAK";
    }

    const [ubahPinRows] = await runner.query(
        `SELECT pin_urut FROM tspk_pin5
         WHERE pin_trs="SO" AND pin_jenis IN ("UBAH", "GANTI") AND pin_nomor=?
           AND pin_acc="Y" AND pin_dipakai=""
         ORDER BY pin_urut DESC LIMIT 1`,
        [nomor],
    );
    const approvedUbahUrut = ubahPinRows.length > 0 ? ubahPinRows[0].pin_urut : null;

    return {
        HasSpkPpic: ppic ? 1 : 0,
        SpkPpic: ppic ? ppic.spk_nomor : "",
        SpkPpicClose: ppic ? Number(ppic.spk_close) : 0,
        Ngedit: ngedit,
        UrutPin: urutPin,
        HasApprovedUbah: approvedUbahUrut !== null,
        approvedUbahUrut,
    };
};

const getApprovedTutupBukuPin = async (conn, nomor) => {
    const runner = conn || db;
    const [rows] = await runner.query(
        `SELECT pin_urut FROM tspk_pin5
         WHERE pin_trs="SO" AND pin_jenis="TUTUPBUKU" AND pin_nomor=?
           AND pin_acc="Y" AND pin_dipakai=""
         ORDER BY pin_urut DESC LIMIT 1`,
        [nomor],
    );
    return rows.length > 0 ? rows[0].pin_urut : null;
};

const getApprovedInvoicePin = async (conn, nomor) => {
    const runner = conn || db;
    const [rows] = await runner.query(
        `SELECT pin_urut FROM tspk_pin5
         WHERE pin_trs="SO" AND pin_jenis="INVOICE" AND pin_nomor=?
           AND pin_acc="Y" AND pin_dipakai=""
         ORDER BY pin_urut DESC LIMIT 1`,
        [nomor],
    );
    return rows.length > 0 ? rows[0].pin_urut : null;
};

const isSoInvoiced = async (conn, nomor, ppicNomor) => {
    const runner = conn || db;
    const [rows] = await runner.query(
        `SELECT 1 FROM tinv_dtl WHERE INVD_Spk_Nomor IN (?, ?) LIMIT 1`,
        [nomor, ppicNomor || nomor],
    );
    return rows.length > 0;
};

const getPdLink = async (nomor, memo = "", fallbackLhk = "") => {
    const [rows] = await db.query(
        `SELECT so_map_nomor, pd_nomor, lhk_nomor, path_desain
         FROM vlink_desain
         WHERE so_map_nomor IN (?, ?)
         ORDER BY pd_nomor, lhk_nomor`,
        [nomor, memo || ""],
    );
    const langsung = rows.filter((r) => r.so_map_nomor === nomor);
    const pakai = langsung.length > 0 ? langsung : rows;
    const lhkDetail = pakai
        .filter((r) => r.lhk_nomor)
        .map((r) => ({
            nomor: r.lhk_nomor,
            pd: r.pd_nomor,
            path: r.path_desain || "",
        }));
    const lhkList = lhkDetail.map((r) => r.nomor);
    return {
        PdNomor: pakai[0]?.pd_nomor || "",
        PdPath: pakai.find((r) => r.path_desain)?.path_desain || "",
        LhkList: lhkList.length > 0 ? lhkList : fallbackLhk ? [fallbackLhk] : [],
        LhkDetail: lhkDetail,
    };
};

const getOmzet = async (cusKode, tahun, kurangTahun = 0) => {
    const targetTahun = parseInt(tahun, 10) - parseInt(kurangTahun, 10);
    const [cus] = await db.query(
        `SELECT cus_kodei FROM tcustomer WHERE cus_kode = ?`,
        [cusKode],
    );
    let kodeCari = cusKode;
    if (cus.length > 0 && cus[0].cus_kodei) {
        kodeCari = cus[0].cus_kodei;
    }
    const [rows] = await db.query(
        `SELECT IFNULL(SUM(debet), 0) AS nominal 
         FROM piutang_debet 
         WHERE flag = 0 
           AND YEAR(tanggal) = ? 
           AND customer IN (SELECT cus_kode FROM tcustomer WHERE cus_kodei = ? OR cus_kode = ?)`,
        [targetTahun, kodeCari, kodeCari],
    );
    return rows[0]?.nominal || 0;
};

const syncNoPoApproval = async (conn, nomor, header, user) => {
    const isKosong = !header.spk_nomor_po || String(header.spk_nomor_po).trim() === "";
    if (isKosong) {
        const [existingPin] = await conn.query(
            `SELECT pin_urut, pin_acc, pin_dipakai FROM tspk_pin5
             WHERE pin_trs = "SO" AND pin_jenis = "NOPO" AND pin_nomor = ?
             ORDER BY pin_urut DESC LIMIT 1`,
            [nomor],
        );
        if (
            existingPin.length > 0 &&
            existingPin[0].pin_acc === "Y" &&
            existingPin[0].pin_dipakai === ""
        ) {
            return false;
        }

        let urut = 1;
        if (existingPin.length > 0) {
            urut = existingPin[0].pin_dipakai ? existingPin[0].pin_urut + 1 : existingPin[0].pin_urut;
        }
        await conn.query(
            `INSERT INTO tspk_pin5
                (pin_trs, pin_jenis, pin_nomor, pin_urut, pin_tgl_trs, pin_ket, pin_tgl_minta, pin_user_minta)
             VALUES ("SO", "NOPO", ?, ?, ?, ?, NOW(), ?)
             ON DUPLICATE KEY UPDATE
                pin_tgl_trs = VALUES(pin_tgl_trs),
                pin_ket = VALUES(pin_ket),
                pin_acc = "",
                pin_tgl_minta = NOW(),
                pin_user_minta = VALUES(pin_user_minta)`,
            [
                nomor,
                urut,
                header.spk_tanggal,
                "SO dibuat/diubah tanpa Nomor PO",
                user.kode,
            ],
        );
        return true;
    }

    await conn.query(
        `DELETE FROM tspk_pin5
         WHERE pin_trs = "SO" AND pin_jenis = "NOPO" AND pin_nomor = ? AND pin_dipakai = ""`,
        [nomor],
    );
    return false;
};

const isiSpkPoDariMppb = async (conn, mppb, spk, mapNomor = "") => {
    const m = String(mppb || "").trim();
    const isi = String(spk || "").trim();
    if (!m || !isi) return 0;

    const zdtClose = await getTanggalTutupBuku();
    const params = [isi, m, String(mapNomor || "")];
    let syaratTutup = "";
    if (zdtClose) {
        syaratTutup = "AND h.po_tanggal >= ?";
        params.push(zdtClose);
    }

    try {
        const [res] = await conn.query(
            `UPDATE tpo_dtl d
             JOIN tpo_hdr h ON h.po_nomor = d.pod_po_nomor
             SET d.pod_spk_nomor = ?
             WHERE d.pod_mppb_nomor = ?
               AND d.pod_bhn_kode <> ''
               AND (
                   d.pod_spk_nomor = ''
                   OR d.pod_spk_nomor = ?
                   OR d.pod_spk_nomor IN (
                       SELECT mm.mspk_nomor
                       FROM tmpb p
                       JOIN tmemospk mm ON mm.mspk_pen_nomor = p.mpb_pen_nomor AND mm.mspk_pen_id = p.mpb_pen_id
                       WHERE p.mpb_nomor = d.pod_mppb_nomor AND IFNULL(p.mpb_pen_nomor, '') <> ''
                   )
               )
               AND d.pod_spk_nomor <> ?
               ${syaratTutup}
               AND NOT EXISTS (
                   SELECT 1 FROM tbpb_hdr b
                   JOIN tbpb_dtl bd ON bd.bpbd_bpb_Nomor = b.bpb_Nomor
                   WHERE b.bpb_po_Nomor = d.pod_po_nomor AND bd.bpbd_bhn_kode = d.pod_bhn_kode
               )`,
            [...params.slice(0, 3), isi, ...params.slice(3)],
        );
        return res.affectedRows;
    } catch (_) {
        return 0;
    }
};

const pushSoToKomitmenKirim = async (soNomor, userKode = "SYSTEM") => {
    try {
        const [[so]] = await db.query(
            `SELECT so_cab, DATE_FORMAT(so_dateline, '%Y-%m-%d') AS dateline
             FROM tsalesorder
             WHERE so_nomor = ? AND so_aktif = 'Y' AND so_close = 0`,
            [soNomor],
        );
        if (!so || !so.dateline) return;
        if (!KOMITMEN_KIRIM_CABANG.includes(so.so_cab)) return;

        const [[periode]] = await db.query(
            `SELECT pjw_nomor FROM tpenjadwalan_ppic_hdr
             WHERE pjw_cab = ? AND pjw_close = 'N' AND ? BETWEEN pjw_tgl1 AND pjw_tgl2
             ORDER BY pjw_tgl1 DESC LIMIT 1`,
            [so.so_cab, so.dateline],
        );
        if (!periode) return;

        const [exists] = await db.query(
            `SELECT 1 FROM tpenjadwalan_ppic_dtl WHERE pjwd_so_nomor = ? LIMIT 1`,
            [soNomor],
        );
        if (exists.length > 0) return;

        const [[soKurang]] = await db.query(
            `SELECT (so_jumlah - IFNULL(so_jumlah_kirim, 0)) AS kurang FROM tsalesorder WHERE so_nomor = ?`,
            [soNomor],
        );
        const kurang = Number(soKurang?.kurang || 0);
        if (kurang <= 0) return;

        await db.query(
            `INSERT INTO tpenjadwalan_ppic_dtl
                (pjwd_pjw_nomor, pjwd_tipe, pjwd_so_nomor, pjwd_rencana, pjwd_tgl_permintaan_kirim, pjwd_status_permintaan, pjwd_user_create)
             VALUES (?, 'SO', ?, ?, ?, 'CLOSE', ?)`,
            [periode.pjw_nomor, soNomor, kurang, so.dateline, userKode],
        );
        await db.query(
            `INSERT IGNORE INTO tpenjadwalan_ppic_so_log (pso_so_nomor, pso_pjw_nomor, pso_sumber) VALUES (?, ?, 'AUTO')`,
            [soNomor, periode.pjw_nomor],
        );
    } catch (_) {}
};

// --- GET BROWSE LIST ---
// Exclude divisi 3 & 6 hardcoded
const getBrowseList = async (filters) => {
    const {
        startDate,
        endDate,
        workshop,
        divisi,
        customer,
        search,
        managerRole,
        authSalesKode,
        userKode,
        canLihatCus = true,
        canLihatHarga = true,
    } = filters;

    if (!startDate || !endDate) {
        throw new Error("Rentang tanggal awal dan akhir harus diisi.");
    }
    if (new Date(startDate) > new Date(endDate)) {
        throw new Error("Tanggal awal tidak boleh lebih besar dari tanggal akhir.");
    }

    let params = [
        startDate,
        endDate,
        startDate,
        endDate,
        startDate, // k: tlhkdesign_status
        startDate, // l: tlhk_cetakmmt_hdr
        startDate, // ppic
        startDate, // sjChk
        startDate, // stbjChk
    ];

    let whereClause = `WHERE y.spk_divisi NOT IN (3, 6)`;

    if (!managerRole && authSalesKode) {
        whereClause += ` AND (y.spk_sal_kode = ? OR y.user_create = ?)`;
        params.push(authSalesKode, userKode || authSalesKode);
    }

    if (workshop && workshop !== "ALL") {
        whereClause += ` AND y.spk_cab = ?`;
        params.push(workshop);
    }

    if (divisi && divisi !== "ALL") {
        whereClause += ` AND y.spk_divisi = ?`;
        params.push(divisi);
    }

    if (customer) {
        whereClause += ` AND y.spk_cus_kode = ?`;
        params.push(customer);
    }

    if (search) {
        const like = `%${search}%`;
        whereClause += ` AND (y.spk_nomor LIKE ? OR y.spk_nama LIKE ? OR c.cus_nama LIKE ? OR sl.sal_nama LIKE ?)`;
        params.push(like, like, like, like);
    }

    const custNameCol = canLihatCus ? "c.cus_nama AS Customer," : "NULL AS Customer,";
    const groupCusCol = canLihatCus ? 'IFNULL(c1.cus_nama, "") AS GroupCustomer,' : "NULL AS GroupCustomer,";
    const hargaCol = canLihatHarga ? "y.spk_harga AS Harga," : "NULL AS Harga,";

    const query = `
        SELECT x.*
        FROM (
            SELECT
                y.spk_nomor AS Nomor, y.user_create AS MO, y.spk_cmo AS CMO,
                DATE_FORMAT(y.spk_cmo_tanggal, '%Y-%m-%d %H:%i:%s') AS TglApproveCmo,
                DATE_FORMAT(y.spk_tanggal, '%Y-%m-%d') AS Tanggal,
                DATE_FORMAT(y.spk_dateline, '%Y-%m-%d') AS Dateline,
                y.spk_statuskerja AS Kepentingan, v.divisi AS Divisi,
                y.spk_divisi AS DivisiKode,
                y.spk_cus_kode AS KodeCustomer, ${custNameCol}
                y.spk_nama AS Nama, y.spk_ukuran AS Ukuran,
                y.spk_cab AS Cab, TRIM(y.spk_workshop) AS Workshop,
                y.spk_pending AS Pending, y.spk_ketpending AS KetPending,
                y.spk_tipe AS Tipe, y.spk_panjang AS Panjang,
                y.spk_lebar AS Lebar, y.spk_gramasi AS Gramasi,
                y.spk_kain AS Kain, y.spk_finishing AS Finishing,
                ${hargaCol}
                DATE_FORMAT(y.date_create, '%Y-%m-%d %H:%i:%s') AS Created,
                y.spk_jumlah AS Pesan,
                IF(y.spk_jumlah_kirim > 0, y.spk_jumlah_kirim, IFNULL(ppic.spk_jumlah_kirim, 0)) AS Kirim,
                (y.spk_jumlah - IF(y.spk_jumlah_kirim > 0, y.spk_jumlah_kirim, IFNULL(ppic.spk_jumlah_kirim, 0))) AS Kurang,
                sl.sal_nama AS Sales, ${groupCusCol}
                y.spk_nomor_po AS PO, y.spk_ketpo AS KetPO,
                DATE_FORMAT(y.spk_tgl_po, '%Y-%m-%d') AS DatePO,
                DATE_FORMAT(y.spk_DatelinePO, '%Y-%m-%d') AS DatelinePO,
                IF(y.spk_close = 1 OR IFNULL(ppic.spk_close, 0) = 1,
                    IF(ppic.spk_nomor IS NOT NULL, "Closed (PPIC)", "Closed"),
                    "Open") AS Status,
                y.spk_close AS CloseStatus,
                y.spk_close_alasan AS AlasanClose, y.spk_pen_nomor AS NoPenawaran,
                y.spk_memo AS MAP, y.spk_repeat AS 'Repeat', y.spk_aktif AS Aktif,
                y.spk_is_so AS is_so,
                IFNULL(ppic.spk_nomor, "") AS SpkPpic,
                DATE_FORMAT(ppic.spk_tanggal, '%Y-%m-%d') AS TglSpkPpic,
                IFNULL(ppic.spk_close, 0) AS SpkPpicClose,
                IFNULL(pin5.pin_acc, "") AS pin_acc,
                IFNULL(pin5.pin_dipakai, "") AS pin_dipakai,
                IFNULL(IF(pin5.pin_acc = "" AND pin5.pin_dipakai = "", "WAIT", IF(pin5.pin_acc = "Y" AND pin5.pin_dipakai = "", "ACC", IF(pin5.pin_acc = "N", "TOLAK", ""))), "") AS Ngedit,
                y.spk_newdesign AS Design_Baru, y.spk_designdone AS Design_Done,
                y.spk_keterangan AS Keterangan, y.spk_invdc AS 'Pesanan/Invoice',
                y.spk_ketbatal AS StsPembatalan,
                IFNULL(pdSo.pd_nomor, IFNULL(pdMap.pd_nomor, "")) AS PdNomor,
                IF(ppic.spk_nomor IS NOT NULL, 1, 0) AS HasSpkPpic,
                IF(sjChk.sjd_spk_nomor IS NOT NULL OR stbjChk.stbjd_spk_nomor IS NOT NULL, 1, 0) AS HasSj
            FROM (
                SELECT
                    spk_nomor, user_create, spk_cmo, NULL AS spk_cmo_tanggal, spk_tanggal, spk_dateline, spk_statuskerja,
                    spk_divisi, spk_cus_kode, spk_nama, spk_ukuran, spk_cab, spk_workshop,
                    spk_pending, spk_ketpending, spk_tipe, spk_panjang, spk_lebar, spk_gramasi,
                    spk_kain, spk_finishing, spk_harga, date_create, spk_jumlah, spk_jumlah_kirim,
                    spk_sal_kode, spk_nomor_po, spk_ketpo, spk_tgl_po, spk_DatelinePO, spk_close, spk_close_alasan,
                    spk_pen_nomor, spk_memo, spk_repeat, spk_aktif, spk_pinjo, spk_accpending,
                    spk_mppb, spk_newdesign, spk_designdone, spk_keterangan, spk_invdc, spk_is_so,
                    spk_ketbatal, spk_sublim, NULL AS spk_lhk_nomor
                FROM tspk
                WHERE spk_tanggal >= CONCAT(?, ' 00:00:00') AND spk_tanggal <= CONCAT(?, ' 23:59:59')
                  AND (
                      (spk_is_so = 1 AND spk_nomor LIKE 'SO-%')
                      OR (
                          spk_is_so = 0
                          AND spk_nomor NOT LIKE 'SO-%'
                          AND (spk_so_ref IS NULL OR spk_so_ref = '')
                      )
                  )
                UNION ALL
                SELECT
                    so_nomor AS spk_nomor, user_create, so_cmo AS spk_cmo, so_cmo_tanggal AS spk_cmo_tanggal,
                    so_tanggal AS spk_tanggal, so_dateline AS spk_dateline, so_statuskerja AS spk_statuskerja,
                    so_divisi AS spk_divisi, so_cus_kode AS spk_cus_kode, so_nama AS spk_nama,
                    so_ukuran AS spk_ukuran, so_cab AS spk_cab, so_workshop AS spk_workshop,
                    so_pending AS spk_pending, so_ketpending AS spk_ketpending, so_tipe AS spk_tipe,
                    so_panjang AS spk_panjang, so_lebar AS spk_lebar, so_gramasi AS spk_gramasi,
                    so_kain AS spk_kain, so_finishing AS spk_finishing, so_harga AS spk_harga,
                    date_create, so_jumlah AS spk_jumlah, so_jumlah_kirim AS spk_jumlah_kirim,
                    so_sal_kode AS spk_sal_kode, so_nomor_po AS spk_nomor_po, so_ketpo AS spk_ketpo,
                    so_tgl_po AS spk_tgl_po, so_datelinepo AS spk_DatelinePO, so_close AS spk_close,
                    so_close_alasan AS spk_close_alasan, so_pen_nomor AS spk_pen_nomor, so_memo AS spk_memo,
                    so_repeat AS spk_repeat, so_aktif AS spk_aktif, so_pinjo AS spk_pinjo,
                    so_accpending AS spk_accpending, so_mppb AS spk_mppb, so_newdesign AS spk_newdesign,
                    so_designdone AS spk_designdone, so_keterangan AS spk_keterangan, so_invdc AS spk_invdc,
                    1 AS spk_is_so, so_ketbatal AS spk_ketbatal, so_sublim AS spk_sublim,
                    so_lhk_nomor AS spk_lhk_nomor
                FROM tsalesorder
                WHERE so_tanggal >= CONCAT(?, ' 00:00:00') AND so_tanggal <= CONCAT(?, ' 23:59:59')
            ) y
            LEFT JOIN tcustomer c ON y.spk_cus_kode = c.cus_kode
            LEFT JOIN tcustomer c1 ON c.cus_kodei = c1.cus_kode
            LEFT JOIN tsales sl ON y.spk_sal_kode = sl.sal_kode
            LEFT JOIN tdivisi v ON y.spk_divisi = v.kode
            LEFT JOIN (
                SELECT lds_spk, lds_user, MAX(lds_tgl) AS lds_tgl, lds_note
                FROM tlhkdesign_status
                WHERE UPPER(lds_status) = "DONE" AND lds_tgl >= ?
                GROUP BY lds_spk
            ) k ON k.lds_spk = y.spk_nomor
            LEFT JOIN (
                SELECT lcd_spk_nomor, SUM(IFNULL(lcd_qty_Cetak, 0)) AS lcd_qty_Cetak, MIN(lch_tanggal) AS lch_tanggal
                FROM tlhk_cetakmmt_dtl
                INNER JOIN tlhk_cetakmmt_hdr ON lch_nomor = lcd_lch_nomor
                WHERE lch_tanggal >= ?
                GROUP BY 1
            ) l ON l.lcd_spk_nomor = CONVERT(y.spk_nomor USING latin1)
            LEFT JOIN tspk ppic
                ON ppic.spk_is_so = 0
                AND ppic.spk_so_ref = CONVERT(y.spk_nomor USING latin1)
                AND ppic.spk_tanggal >= ?
            LEFT JOIN (
                SELECT pin_nomor, pin_acc, pin_dipakai FROM (
                    SELECT pin_nomor, pin_acc, pin_dipakai,
                           ROW_NUMBER() OVER (
                               PARTITION BY pin_nomor
                               ORDER BY pin_tgl_minta DESC, pin_urut DESC, pin_jenis
                           ) AS rn
                    FROM tspk_pin5 WHERE pin_trs = "SO" AND pin_jenis != "NOPO"
                ) t WHERE rn = 1
            ) pin5 ON pin5.pin_nomor = CONVERT(y.spk_nomor USING latin1)
            LEFT JOIN (
                SELECT DISTINCT sjd_spk_nomor
                FROM tsj_dtl
                INNER JOIN tsj_hdr ON sj_nomor = sjd_sj_nomor
                WHERE sj_tanggal >= ?
            ) sjChk ON sjChk.sjd_spk_nomor = IFNULL(ppic.spk_nomor, CONVERT(y.spk_nomor USING latin1))
            LEFT JOIN (
                SELECT DISTINCT d.STBJD_SPK_Nomor AS stbjd_spk_nomor
                FROM tstbj_dtl d
                INNER JOIN tstbj_hdr h ON h.stbj_nomor = d.STBJD_STBJ_Nomor
                WHERE h.stbj_tanggal >= ?
            ) stbjChk ON stbjChk.stbjd_spk_nomor = IFNULL(ppic.spk_nomor, CONVERT(y.spk_nomor USING latin1))
            LEFT JOIN (
                SELECT so_map_nomor, MIN(pd_nomor) AS pd_nomor
                FROM vlink_desain GROUP BY so_map_nomor
            ) pdSo ON pdSo.so_map_nomor = CONVERT(y.spk_nomor USING utf8mb4)
            LEFT JOIN (
                SELECT so_map_nomor, MIN(pd_nomor) AS pd_nomor
                FROM vlink_desain GROUP BY so_map_nomor
            ) pdMap ON y.spk_memo IS NOT NULL AND y.spk_memo <> '' AND pdMap.so_map_nomor = CONVERT(y.spk_memo USING utf8mb4)
            ${whereClause}
        ) x
        ORDER BY x.Tanggal DESC, x.Nomor DESC
    `;

    const [rows] = await db.query(query, params);
    return rows;
};

// Gambar SO: folder sama dengan Manksi ({cab}/{nomor}.jpg), fallback ke gambar MAP asalnya
const attachImageUrls = (header, nomor) => {
    const cab = String(header.spk_cab || "").trim() || "HO-";
    const memo = String(header.spk_memo || "").trim();
    header.imageUrl = buildImageUrl([
        `${cab}/${nomor}.jpg`,
        ...(memo ? [`${cab}/map/${memo}.jpg`] : []),
    ]);
    header.accImageUrl = buildImageUrl([`${cab}/${nomor}-acc.jpg`]);
};

// --- GET DETAIL SO (FORM MODE & VIEW) ---
const getDetail = async (nomor) => {
    const [headerRows] = await db.query(
        `SELECT s.*, j.jo_nama, a.sal_nama, p.perush_nama, c.cus_nama, c.cus_perfect,
            IFNULL((SELECT mkb_nomor FROM tmkb_hdr WHERE mkb_spk_nomor = s.so_nomor ORDER BY mkb_tanggal DESC LIMIT 1), "") AS mkb,
            IFNULL((SELECT DATE_FORMAT(mkb_tanggal, "%Y-%m-%d") FROM tmkb_hdr WHERE mkb_spk_nomor = s.so_nomor ORDER BY mkb_tanggal DESC LIMIT 1), "") AS dtmkb,
            IFNULL(m.mpb_jmlorder, 0) AS jmlmppb,
            IFNULL((
                SELECT SUM(d.invd_jumlah)
                FROM retail.tinv_hdr h
                INNER JOIN retail.tinv_dtl d ON d.invd_inv_nomor = h.inv_nomor
                WHERE h.inv_nomor = s.so_invdc AND LEFT(s.so_divisi, 1) <> '3'
            ), 0) AS jmlinvdc,
            map.mspk_acc_customer AS map_acc_customer,
            DATE_FORMAT(map.mspk_acc_tanggal, '%Y-%m-%d') AS map_acc_tanggal,
            DATE_FORMAT(s.so_tanggal, '%Y-%m-%d') AS so_tanggal,
            DATE_FORMAT(s.so_dateline, '%Y-%m-%d') AS so_dateline,
            DATE_FORMAT(s.so_tgl_po, '%Y-%m-%d') AS so_tgl_po,
            DATE_FORMAT(s.so_datelinepo, '%Y-%m-%d') AS so_datelinepo,
            DATE_FORMAT(s.so_acc_tanggal, '%Y-%m-%d') AS so_acc_tanggal,
            DATE_FORMAT(s.so_tglaccproof, '%Y-%m-%d') AS so_tglaccproof
         FROM tsalesorder s
         LEFT JOIN tjenisorder j ON s.so_jo_kode = j.jo_kode
         LEFT JOIN tsales a ON s.so_sal_kode = a.sal_kode
         LEFT JOIN tperusahaan p ON s.so_perush_kode = p.perush_kode
         LEFT JOIN tcustomer c ON s.so_cus_kode = c.cus_kode
         LEFT JOIN tmpb m ON s.so_mppb = m.mpb_nomor
         LEFT JOIN tmemospk map ON map.mspk_nomor = s.so_memo
         WHERE s.so_nomor = ?`,
        [nomor],
    );

    if (headerRows.length > 0) {
        const header = [mapSoHeaderRow(headerRows[0])];

        const [pinCus] = await db.query(
            `SELECT IF(cusp_acc = "Y", "ACC", IF(cusp_acc = "N", "TOLAK", "Y")) AS acc FROM tcustomer_pin WHERE cusp_nomor = ?`,
            [nomor],
        );
        const pin_customer = pinCus.length > 0 ? pinCus[0].acc : "N";

        const [pinHarga] = await db.query(
            `SELECT IF(pin_acc = "Y", "ACC", IF(pin_acc = "N", "TOLAK", "MINTA ACC")) AS acc FROM tspk_pin WHERE pin_nomor = ?`,
            [nomor],
        );
        const ketpo_acc = pinHarga.length > 0 ? pinHarga[0].acc : "";

        const [pinPrio] = await db.query(
            `SELECT IF(pin_acc = "Y", "ACC", IF(pin_acc = "N", "TOLAK", "MINTA ACC")) AS acc FROM tspk_pin_prioritas WHERE pin_nomor = ?`,
            [nomor],
        );
        let kepentingan_acc = pinPrio.length > 0 ? pinPrio[0].acc : "";

        const [pinNoPo] = await db.query(
            `SELECT IF(pin_acc = "Y", "ACC", IF(pin_acc = "N", "TOLAK", "MINTA ACC")) AS acc
             FROM tspk_pin5
             WHERE pin_trs = "SO" AND pin_jenis = "NOPO" AND pin_nomor = ?
             ORDER BY pin_urut DESC LIMIT 1`,
            [nomor],
        );
        const nopo_acc = pinNoPo.length > 0 ? pinNoPo[0].acc : "";

        header[0].isSalesOrder = true;
        header[0].isLegacy = false;
        header[0].pin_customer = pin_customer;
        header[0].ketpo_acc = ketpo_acc;
        header[0].kepentingan_acc = kepentingan_acc;
        header[0].nopo_acc = nopo_acc;

        const ppicInfo = await getPpicTurunanInfo(null, nomor);
        header[0].HasSpkPpic = ppicInfo.HasSpkPpic;
        header[0].SpkPpic = ppicInfo.SpkPpic;
        header[0].SpkPpicClose = ppicInfo.SpkPpicClose;
        header[0].Ngedit = ppicInfo.Ngedit;
        header[0].StatusEdit = ppicInfo.Ngedit;
        header[0].UrutPin = ppicInfo.UrutPin;
        header[0].HasApprovedUbah = ppicInfo.HasApprovedUbah;
        const invoiced = await isSoInvoiced(null, nomor, ppicInfo.SpkPpic);
        header[0].IsInvoiced = invoiced ? 1 : 0;
        header[0].HasApprovedInvoice = invoiced
            ? !!(await getApprovedInvoicePin(null, nomor))
            : false;
        const zdtClose = await getTanggalTutupBuku();
        const tglDok = new Date(header[0].spk_tanggal);
        header[0].isTutupBuku = !!(
            zdtClose &&
            tglDok < zdtClose &&
            !(await getApprovedTutupBukuPin(null, nomor))
        );
        Object.assign(
            header[0],
            await getPdLink(nomor, header[0].spk_memo, header[0].spk_lhk_nomor),
        );

        const [alokasi] = await db.query(
            `SELECT soa_urut AS urut, soa_alamat AS alamat, soa_toko AS toko, soa_kota AS kota,
                    soa_person AS person, soa_hp AS hp, soa_jumlah AS jumlah
             FROM tsalesorder_alokasi WHERE soa_so_nomor = ? ORDER BY soa_urut`,
            [nomor],
        );

        const [dtlSize] = await db.query(
            `SELECT sos_size AS size, sos_qty AS qty,
                    sos_ld AS ld, sos_pb AS pb,
                    sos_pl_pendek AS pl_pendek, sos_pl_panjang AS pl_panjang,
                    sos_p_bahu AS p_bahu, sos_l_lengan AS l_lengan, sos_l_manset AS l_manset,
                    sos_l_pinggang AS l_pinggang, sos_p_celana AS p_celana,
                    sos_l_panggul AS l_panggul, sos_l_paha AS l_paha,
                    sos_pesak AS pesak, sos_l_lutut AS l_lutut, sos_l_bawah AS l_bawah
             FROM tsalesorder_size WHERE sos_so_nomor = ? AND sos_qty > 0`,
            [nomor],
        );

        const [ketKomponen] = await db.query(
            `SELECT CAST(
                 GROUP_CONCAT(
                     CONCAT(b.skk_kode, '= ', a.nama, ': ', b.skk_ket)
                     ORDER BY b.skk_kode
                     SEPARATOR '\r\n'
                 ) AS CHAR
             ) AS ketKomponen
             FROM tspk_ketkomponen b
             LEFT JOIN tketkomponen a ON a.kode = b.skk_kode
             WHERE b.skk_spk = ?`,
            [nomor],
        );

        const komponen = await getKetKomponenGrid(nomor);

        attachImageUrls(header[0], nomor);

        return {
            header: header[0],
            alokasi,
            dtlKaosan: [],
            dtlSize,
            komponen,
            ketKomponen: ketKomponen[0]?.ketKomponen || "",
        };
    }

    // Fallback: Legacy tspk
    const [legacyRows] = await db.query(
        `SELECT s.*, j.jo_nama, a.sal_nama, p.perush_nama, c.cus_nama, c.cus_perfect,
            IFNULL((SELECT mkb_nomor FROM tmkb_hdr WHERE mkb_spk_nomor = s.spk_nomor ORDER BY mkb_tanggal DESC LIMIT 1), "") AS mkb,
            IFNULL((SELECT DATE_FORMAT(mkb_tanggal, "%Y-%m-%d") FROM tmkb_hdr WHERE mkb_spk_nomor = s.spk_nomor ORDER BY mkb_tanggal DESC LIMIT 1), "") AS dtmkb,
            IFNULL(m.mpb_jmlorder, 0) AS jmlmppb,
            map.mspk_acc_customer AS map_acc_customer,
            DATE_FORMAT(map.mspk_acc_tanggal, '%Y-%m-%d') AS map_acc_tanggal,
            DATE_FORMAT(s.spk_tanggal, '%Y-%m-%d') AS spk_tanggal,
            DATE_FORMAT(s.spk_dateline, '%Y-%m-%d') AS spk_dateline,
            DATE_FORMAT(s.spk_tgl_po, '%Y-%m-%d') AS spk_tgl_po,
            DATE_FORMAT(s.spk_datelinepo, '%Y-%m-%d') AS spk_datelinepo,
            NULL AS spk_acc_tanggal
         FROM tspk s
         LEFT JOIN tjenisorder j ON s.spk_jo_kode = j.jo_kode
         LEFT JOIN tsales a ON s.spk_sal_kode = a.sal_kode
         LEFT JOIN tperusahaan p ON s.spk_perush_kode = p.perush_kode
         LEFT JOIN tcustomer c ON s.spk_cus_kode = c.cus_kode
         LEFT JOIN tmpb m ON s.spk_mppb = m.mpb_nomor
         LEFT JOIN tmemospk map ON map.mspk_nomor = s.spk_memo
         WHERE s.spk_nomor = ?`,
        [nomor],
    );

    if (legacyRows.length === 0) throw new Error("Data SO tidak ditemukan.");

    const header = [{ ...legacyRows[0] }];
    header[0].isSalesOrder = true;
    header[0].isLegacy = true;

    const ppicInfo = await getPpicTurunanInfo(null, nomor);
    header[0].HasSpkPpic = ppicInfo.HasSpkPpic;
    header[0].SpkPpic = ppicInfo.SpkPpic;
    header[0].SpkPpicClose = ppicInfo.SpkPpicClose;
    header[0].Ngedit = ppicInfo.Ngedit;
    header[0].StatusEdit = ppicInfo.Ngedit;
    header[0].UrutPin = ppicInfo.UrutPin;
    header[0].HasApprovedUbah = ppicInfo.HasApprovedUbah;
    const invoiced = await isSoInvoiced(null, nomor, ppicInfo.SpkPpic);
    header[0].IsInvoiced = invoiced ? 1 : 0;
    header[0].HasApprovedInvoice = invoiced
        ? !!(await getApprovedInvoicePin(null, nomor))
        : false;
    const zdtClose = await getTanggalTutupBuku();
    const tglDok = new Date(header[0].spk_tanggal);
    header[0].isTutupBuku = !!(
        zdtClose &&
        tglDok < zdtClose &&
        !(await getApprovedTutupBukuPin(null, nomor))
    );

    const [dtlSize] = await db.query(
        `SELECT spks_size AS size, spks_qty AS qty,
                spks_ld AS ld, spks_b AS pb,
                spks_pl_pendek AS pl_pendek, spks_pl_panjang AS pl_panjang,
                spks_p_bahu AS p_bahu, spks_l_lengan AS l_lengan, spks_l_manset AS l_manset,
                spks_l_pinggang AS l_pinggang, spks_p_celana AS p_celana,
                spks_l_panggul AS l_panggul, spks_l_paha AS l_paha,
                spks_pesak AS pesak, spks_l_lutut AS l_lutut, spks_l_bawah AS l_bawah
         FROM tspk_size WHERE spks_nomor = ? AND spks_qty > 0`,
        [nomor],
    );

    const komponen = await getKetKomponenGrid(nomor);
    attachImageUrls(header[0], nomor);

    return {
        header: header[0],
        alokasi: [],
        dtlKaosan: [],
        dtlSize,
        komponen,
        ketKomponen: "",
    };
};

// --- SAVE SO (CREATE / UPDATE) ---
const saveData = async (payload, user) => {
    const {
        header,
        alokasi,
        dtlSize,
        dtlKetKomponen,
        isEdit,
    } = payload;

    let approvedUbahPin = null;
    let approvedTutupBukuUrut = null;
    let approvedInvoiceUrut = null;
    let penLama = { nomor: "", id: "" };
    let ppicInfo = null;

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        let nomor = header.spk_nomor;
        const divisiStr = String(header.spk_divisi || "").charAt(0);

        if (isEdit) {
            ppicInfo = await getPpicTurunanInfo(conn, nomor);
            if (ppicInfo.HasApprovedUbah) {
                approvedUbahPin = { urut: ppicInfo.approvedUbahUrut };
            }
            approvedTutupBukuUrut = await getApprovedTutupBukuPin(conn, nomor);
        }

        // 1. Validasi Tutup Buku
        const zdtClose = await getTanggalTutupBuku();
        if (
            zdtClose &&
            new Date(header.spk_tanggal) < zdtClose &&
            !approvedTutupBukuUrut
        ) {
            throw new Error("Anda tidak boleh input/ubah di tanggal periode yang sudah diclose.");
        }

        // 2. Validasi Header Wajib
        if (!header.spk_perush_kode) throw new Error("Perusahaan belum diisi.");
        if (!header.spk_cus_kode) throw new Error("Customer belum diisi.");
        if (!header.spk_sal_kode) throw new Error("Sales belum diisi.");
        if (!header.spk_jo_kode) throw new Error("Jenis Order belum diisi.");
        if (!header.spk_nama) throw new Error("Nama SO belum diisi.");
        if (!header.spk_cab) throw new Error("Kode Workshop (Cabang) harus diisi.");
        if (divisiStr === "4" && (!header.spk_tipe || String(header.spk_tipe).trim() === "")) {
            throw new Error("Tipe SO (Premium/Medium/Reguler) wajib dipilih untuk Divisi Garmen.");
        }
        const JO_WAJIB_MAP = ["BU", "WP", "JS", "JK"];
        if (
            JO_WAJIB_MAP.includes(String(header.spk_jo_kode || "").toUpperCase().trim()) &&
            !header.spk_memo &&
            !header.spk_nomormemo
        ) {
            throw new Error(`No. MAP wajib diisi untuk Jenis Order ${header.spk_jo_kode}.`);
        }

        // 3. Validasi PO & Dateline
        if (!header.spk_nomor_po || String(header.spk_nomor_po).trim() === "") {
            header.spk_tgl_po = null;
            header.spk_datelinepo = null;
        } else if (
            header.spk_datelinepo &&
            header.spk_tgl_po &&
            new Date(header.spk_datelinepo) < new Date(header.spk_tgl_po)
        ) {
            throw new Error("Tanggal Dateline PO harus lebih besar atau sama dengan Tanggal PO.");
        }

        // 4. Ukuran MMT / Spanduk
        if (
            (divisiStr === "1" || divisiStr === "5") &&
            (!header.spk_panjang || !header.spk_lebar)
        ) {
            throw new Error("Ukuran Panjang dan Lebar harus diisi untuk divisi MMT/Spanduk.");
        }

        delete header.spk_bhn_kode;

        // 7. Gate BAST MAP Garmen (Divisi 4)
        if (divisiStr === "4" && header.spk_memo) {
            const [mapBastRows] = await conn.query(
                `SELECT mspk_bastnew FROM tmemospk WHERE mspk_nomor = ?`,
                [header.spk_memo],
            );
            if (
                mapBastRows.length === 0 ||
                Number(mapBastRows[0].mspk_bastnew) !== 1
            ) {
                throw new Error("MAP yang digunakan belum dibuatkan Cetak BAST. Silakan buat BAST MAP terlebih dahulu.");
            }
        }

        // 8. Alokasi Qty vs SO Qty
        const qtyPesan = Number(header.spk_jumlah || 0);
        if (alokasi && alokasi.length > 0) {
            const sumAlokasi = alokasi.reduce(
                (acc, curr) => acc + Number(curr.jumlah || 0),
                0,
            );
            if (sumAlokasi > 0 && sumAlokasi !== qtyPesan) {
                throw new Error("Jumlah SO vs Total Qty Alokasi beda. Silahkan cek dulu.");
            }
        }

        header.spk_hargafee =
            Math.round(
                ((Number(header.spk_harga) || 0) -
                    (Number(header.spk_hargariil) || 0)) *
                    100,
            ) / 100;

        let flagBahan = String(header.spk_bahan || "").toUpperCase();
        if (!flagBahan && isEdit) {
            const [cur] = await conn.query(
                `SELECT so_bahan FROM tsalesorder WHERE so_nomor = ?`,
                [nomor],
            );
            flagBahan = cur[0]?.so_bahan || "Y";
        }
        if (divisiStr !== "4") {
            flagBahan = "Y";
        } else {
            flagBahan = flagBahan === "N" ? "N" : "Y";
        }
        if (flagBahan === "N" && isEdit) {
            const [adaMkb] = await conn.query(
                `SELECT mkb_nomor FROM tmkb_hdr WHERE mkb_spk_nomor = ? LIMIT 1`,
                [nomor],
            );
            if (adaMkb.length > 0) {
                throw new Error(`SO ini sudah dibuatkan MKB ${adaMkb[0].mkb_nomor}, tidak bisa dijadikan Non Bahan. Hapus MKB terlebih dahulu.`);
            }
        }
        header.spk_bahan = flagBahan;

        // Plafon piutang check
        const nilaiOrder = hitungNilaiOrder(header);
        const plafonCheck = await checkPlafonSo(conn, header.spk_cus_kode, nilaiOrder, {
            allowPasif: !!isEdit,
        });

        if (!isEdit) {
            nomor = await generateNomor(conn, header.spk_perush_kode, header.spk_jo_kode);
            header.spk_nomor = nomor;
            header.user_create = (user.kode || user.sales_kode || "MOBILE").toUpperCase().slice(0, 10);
            header.date_create = new Date();
            header.spk_aktif = plafonCheck.butuhPin ? "N" : "Y";
            if (header.spk_cmo) {
                header.spk_cmo_tanggal = new Date();
            }

            const noPoPendingCreate = await syncNoPoApproval(conn, nomor, header, user);
            if (noPoPendingCreate) header.spk_aktif = "N";

            if (!header.spk_memo) {
                if (header.spk_acc_customer !== "Y") {
                    throw new Error("Customer belum menyetujui pesanan ini. SO tidak bisa disimpan.");
                }
                if (!header.spk_acc_tanggal) {
                    throw new Error("Tanggal persetujuan customer wajib diisi.");
                }
            }

            await conn.query(`INSERT INTO tsalesorder SET ?`, [
                mapSpkHeaderToSo(cleanHeader(header)),
            ]);
        } else {
            const [existingRows] = await conn.query(
                `SELECT so_acc_customer, so_cmo, so_harga, so_hargariil, so_pen_nomor, so_pen_id,
                        so_sal_kode, user_create, so_close, so_tanggal, so_divisi
                 FROM tsalesorder WHERE so_nomor = ? FOR UPDATE`,
                [nomor],
            );
            const existingData = existingRows[0];
            if (!existingData) {
                throw new Error("SO tidak ditemukan atau merupakan data legacy (read-only).");
            }
            assertDocumentEditable({
                label: "SO",
                salesKode: existingData.so_sal_kode,
                userCreate: existingData.user_create,
                isClosed: Number(existingData.so_close) === 1,
                statusPin: ppicInfo.Ngedit,
                isTutupBuku: !!(
                    zdtClose &&
                    new Date(existingData.so_tanggal) < zdtClose &&
                    !approvedTutupBukuUrut
                ),
                user,
            });
            if (
                String(existingData.so_divisi || "").charAt(0) === "3" &&
                String(existingData.so_cmo || "").trim() !== ""
            ) {
                throw new Error("SO divisi Kaosan yang sudah di-approve CMO hanya bisa diubah oleh CMO lewat MANKSI.");
            }
            penLama = {
                nomor: existingData.so_pen_nomor || "",
                id: existingData.so_pen_id || "",
            };

            const isApprovedChangeFlow = !!approvedUbahPin;
            if (ppicInfo?.HasSpkPpic && ppicInfo?.SpkPpicClose !== 1) {
                throw new Error(`SO ini sudah memiliki SPK PPIC turunan (${ppicInfo.SpkPpic}) yang masih Open. Minta PPIC close terlebih dahulu.`);
            }

            if (ppicInfo?.HasSpkPpic && ppicInfo?.SpkPpicClose === 1 && !isApprovedChangeFlow) {
                throw new Error(`SPK PPIC turunan sudah di-close. Silakan ajukan "Pengajuan Perubahan Data" dan tunggu ACC sebelum mengubah SO.`);
            }

            const hargaBerubah =
                Number(existingData.so_harga || 0) !== Number(header.spk_harga || 0) ||
                Number(existingData.so_hargariil || 0) !== Number(header.spk_hargariil || 0);

            if (hargaBerubah && (await isSoInvoiced(conn, nomor, ppicInfo?.SpkPpic))) {
                approvedInvoiceUrut = await getApprovedInvoicePin(conn, nomor);
                if (!approvedInvoiceUrut) {
                    throw new Error("SO ini sudah diinvoice, harga terkunci. Silakan ajukan Pengajuan Perubahan Data (INVOICE).");
                }
            }

            if (!header.spk_memo) {
                const wasAlreadyApproved = existingData.so_acc_customer === "Y";
                if (!wasAlreadyApproved && header.spk_acc_customer === "Y" && !header.spk_acc_tanggal) {
                    throw new Error("Tanggal persetujuan customer wajib diisi.");
                }
            }

            if (header.spk_cmo && !existingData.so_cmo) {
                header.spk_cmo_tanggal = new Date();
            } else if (!header.spk_cmo) {
                header.spk_cmo_tanggal = null;
            }

            header.user_modified = (user.kode || user.sales_kode || "MOBILE").toUpperCase().slice(0, 10);
            header.date_modified = new Date();

            let pasif = false;
            if (plafonCheck.butuhPin) {
                const [cp] = await conn.query(
                    `SELECT cusp_acc FROM tcustomer_pin WHERE cusp_nomor = ?`,
                    [nomor],
                );
                if (!cp.length || cp[0].cusp_acc !== "Y") pasif = true;
            }
            if (["MINTA ACC", "TOLAK"].includes(header.kepentingan_acc)) pasif = true;
            if (["MINTA ACC", "TOLAK"].includes(header.ketpo_acc)) pasif = true;
            if (["MINTA ACC", "TOLAK"].includes(header.spk_pinjo)) pasif = true;

            const noPoPendingEdit = await syncNoPoApproval(conn, nomor, header, user);
            if (noPoPendingEdit) pasif = true;

            header.spk_aktif = pasif ? "N" : "Y";

            await conn.query(`UPDATE tsalesorder SET ? WHERE so_nomor = ?`, [
                mapSpkHeaderToSo(cleanHeader(header)),
                nomor,
            ]);

            await conn.query(`DELETE FROM tsalesorder_alokasi WHERE soa_so_nomor = ?`, [nomor]);
            await conn.query(`DELETE FROM tsalesorder_size WHERE sos_so_nomor = ?`, [nomor]);
        }

        // Update tcustomer_pin plafon
        const pinUser = (user.kode || user.sales_kode || "MOBILE").toUpperCase().slice(0, 10);
        if (plafonCheck.butuhPin) {
            await conn.query(
                `INSERT INTO tcustomer_pin (cusp_kode, cusp_nomor, cusp_tgl_minta, cusp_user_minta)
                 VALUES (?, ?, NOW(), ?)
                 ON DUPLICATE KEY UPDATE cusp_tgl_minta=NOW(), cusp_user_minta=?`,
                [header.spk_cus_kode, nomor, pinUser, pinUser],
            );
        } else {
            await conn.query(`DELETE FROM tcustomer_pin WHERE cusp_nomor = ?`, [nomor]);
        }

        // Sinkronisasi tbarang
        await conn.query(`DELETE FROM tbarang WHERE brg_kode = ?`, [nomor]);
        await conn.query(
            `INSERT INTO tbarang (brg_kode, brg_name, brg_ukuran, brg_kain, brg_finishing, brg_harga, brg_divisi, user_create, date_create)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
            [
                nomor,
                header.spk_nama,
                header.spk_ukuran,
                header.spk_kain,
                header.spk_finishing,
                header.spk_harga,
                header.spk_divisi,
                user.kode,
            ],
        );

        // Alokasi
        if (alokasi && alokasi.length > 0) {
            for (let i = 0; i < alokasi.length; i++) {
                const item = alokasi[i];
                if (item.alamat || item.kota || item.toko) {
                    await conn.query(
                        `INSERT INTO tsalesorder_alokasi
                            (soa_so_nomor, soa_urut, soa_alamat, soa_toko, soa_kota, soa_person, soa_hp, soa_jumlah)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                        [
                            nomor,
                            i + 1,
                            item.alamat,
                            item.toko || "",
                            item.kota,
                            item.person,
                            item.hp,
                            item.jumlah,
                        ],
                    );
                }
            }
        }

        // Detail Size Garmen (Divisi 4)
        const joUpper = String(header.spk_jo_kode || "").toUpperCase().trim();
        const jenisUpper = String(header.JenisOrder || "").toUpperCase();
        if (
            divisiStr === "4" &&
            !["BR", "SB", "SD", "PL", "DP", "TG", "PM", "LL", "CM"].includes(joUpper) &&
            !jenisUpper.includes("CELEMEK")
        ) {
            const totalSize = (dtlSize || []).reduce((s, r) => s + Number(r.qty || 0), 0);
            if (totalSize === 0) {
                throw new Error("Divisi Garmen: Qty Order di Detail Size harus diisi.");
            }
            if (totalSize !== qtyPesan) {
                throw new Error("Jumlah SO vs Total Qty Order di detail size harus sama.");
            }
            const isBawahan = joUpper === "CL";
            const isWearpack = joUpper === "WP";
            const isAtasan = !isBawahan && !isWearpack;

            for (const item of dtlSize) {
                if (Number(item.qty) > 0) {
                    const barcode = header.spk_tipe === "Premium" ? `99${nomor}` : "";
                    await conn.query(
                        `INSERT INTO tsalesorder_size
                            (sos_so_nomor, sos_size, sos_qty, sos_barcode,
                             sos_ld, sos_pb, sos_pl_pendek, sos_pl_panjang, sos_p_bahu,
                             sos_l_lengan, sos_l_manset, sos_l_pinggang, sos_p_celana,
                             sos_l_panggul, sos_l_paha, sos_pesak, sos_l_lutut, sos_l_bawah)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        [
                            nomor,
                            item.size,
                            item.qty,
                            barcode,
                            isBawahan ? 0 : item.ld || 0,
                            isBawahan ? 0 : item.pb || 0,
                            isBawahan ? 0 : item.pl_pendek || 0,
                            isBawahan ? 0 : item.pl_panjang || 0,
                            isBawahan ? 0 : item.p_bahu || 0,
                            isBawahan ? 0 : item.l_lengan || 0,
                            isBawahan ? 0 : item.l_manset || 0,
                            isAtasan ? 0 : item.l_pinggang || 0,
                            isAtasan ? 0 : item.p_celana || 0,
                            isAtasan ? 0 : item.l_panggul || 0,
                            isAtasan ? 0 : item.l_paha || 0,
                            isAtasan ? 0 : item.pesak || 0,
                            isAtasan ? 0 : item.l_lutut || 0,
                            isAtasan ? 0 : item.l_bawah || 0,
                        ],
                    );
                }
            }
        }

        // Komponen
        await conn.query(`DELETE FROM tspk_ketkomponen WHERE skk_spk = ?`, [nomor]);
        if (dtlKetKomponen && Array.isArray(dtlKetKomponen)) {
            for (const k of dtlKetKomponen) {
                if (k.pakai) {
                    await conn.query(
                        `INSERT INTO tspk_ketkomponen (skk_spk, skk_kode, skk_ket) VALUES (?, ?, ?)`,
                        [nomor, k.kode, k.ket || ""],
                    );
                }
            }
        }

        // Penawaran update
        const penBaru = {
            nomor: header.spk_pen_nomor || "",
            id: header.spk_pen_id || "",
        };

        if (
            isEdit &&
            penLama.nomor &&
            (penLama.nomor !== penBaru.nomor || penLama.id !== penBaru.id)
        ) {
            await conn.query(
                `UPDATE tpenawaran_dtl SET pend_status="" WHERE pend_pen_nomor=? AND pend_id=?`,
                [penLama.nomor, penLama.id],
            );
        }

        if (penBaru.nomor) {
            await conn.query(
                `UPDATE tpenawaran_dtl SET pend_status="CLOSE" WHERE pend_pen_nomor=? AND pend_id=?`,
                [penBaru.nomor, penBaru.id],
            );
        }

        // Auto-close MAP terkait
        if (!isEdit && header.spk_memo) {
            await conn.query(
                `UPDATE tmemospk SET mspk_close="Y", user_modified=?, date_modified=NOW() WHERE mspk_nomor=?`,
                [user.kode, header.spk_memo],
            );
        }

        // Consume PIN-5
        if (approvedTutupBukuUrut) {
            await conn.query(
                `UPDATE tspk_pin5 SET pin_dipakai="Y" WHERE pin_trs="SO" AND pin_jenis="TUTUPBUKU" AND pin_nomor=? AND pin_urut=?`,
                [nomor, approvedTutupBukuUrut],
            );
        }

        if (approvedInvoiceUrut) {
            await conn.query(
                `UPDATE tspk_pin5 SET pin_dipakai="Y" WHERE pin_trs="SO" AND pin_jenis="INVOICE" AND pin_nomor=? AND pin_urut=?`,
                [nomor, approvedInvoiceUrut],
            );
        }

        if (approvedUbahPin) {
            await conn.query(
                `UPDATE tspk_pin5 SET pin_dipakai="Y"
                 WHERE pin_trs="SO" AND pin_jenis IN ("UBAH","GANTI") AND pin_nomor=? AND pin_urut=?`,
                [nomor, approvedUbahPin.urut],
            );

            const [turunanRows] = await conn.query(
                `SELECT spk_nomor FROM tspk WHERE spk_so_ref = ? AND spk_is_so = 0`,
                [nomor],
            );
            if (turunanRows.length > 0) {
                const turunanNomor = turunanRows[0].spk_nomor;
                await conn.query(
                    `UPDATE tspk SET
                        spk_perush_kode = ?, spk_cus_kode = ?, spk_sal_kode = ?, spk_jo_kode = ?,
                        spk_nama = ?, spk_nama2 = ?, spk_ukuran = ?, spk_jumlah = ?,
                        spk_dateline = ?, spk_kain = ?, spk_finishing = ?, spk_gramasi = ?,
                        spk_panjang = ?, spk_lebar = ?, spk_tipe = ?, spk_statuskerja = ?,
                        spk_sablon = ?, spk_bordir = ?, spk_sublim = ?, spk_cab = ?, spk_workshop = ?,
                        spk_nomor_po = ?, spk_tgl_po = ?, spk_datelinepo = ?, spk_ketpo = ?,
                        spk_harga = ?, spk_lama = ?, spk_pinjo = ?, spk_keterangan = ?,
                        spk_mppb = ?, spk_invdc = ?, spk_pen_nomor = ?, spk_pen_id = ?,
                        spk_memo = ?, spk_close = 0, spk_close_alasan = '',
                        user_modified = ?, date_modified = NOW()
                     WHERE spk_nomor = ?`,
                    [
                        header.spk_perush_kode,
                        header.spk_cus_kode,
                        header.spk_sal_kode,
                        header.spk_jo_kode,
                        header.spk_nama,
                        header.spk_nama2 || "",
                        header.spk_ukuran,
                        header.spk_jumlah,
                        header.spk_dateline,
                        header.spk_kain,
                        header.spk_finishing,
                        header.spk_gramasi,
                        header.spk_panjang,
                        header.spk_lebar,
                        header.spk_tipe,
                        header.spk_statuskerja,
                        header.spk_sablon || "N",
                        header.spk_bordir || "N",
                        header.spk_sublim || "N",
                        header.spk_cab,
                        header.spk_workshop,
                        header.spk_nomor_po || "",
                        header.spk_tgl_po || null,
                        header.spk_datelinepo || null,
                        header.spk_ketpo || "",
                        header.spk_harga,
                        header.spk_lama || "",
                        header.spk_pinjo || "",
                        header.spk_keterangan || "",
                        header.spk_mppb || "",
                        header.spk_invdc || "",
                        header.spk_pen_nomor || "",
                        header.spk_pen_id || "",
                        header.spk_memo || "",
                        user.kode,
                        turunanNomor,
                    ],
                );
            }
        }

        if (header.spk_mppb && header.spk_aktif === "Y") {
            await isiSpkPoDariMppb(conn, header.spk_mppb, nomor, header.spk_memo || "");
        }

        await conn.commit();

        pushSoToKomitmenKirim(nomor, user.kode);

        return {
            nomor,
            butuhPin: plafonCheck.butuhPin,
            plafonExceeded: plafonCheck.isOverPlafon,
            plafonInfo: {
                plafonLimit: plafonCheck.plafonLimit,
                sisaPiutang: plafonCheck.sisaPiutang,
                nilaiOrder: plafonCheck.nilaiOrder,
                totalBeban: plafonCheck.totalBeban,
                tunggakan90: plafonCheck.tunggakan90,
                kategori: plafonCheck.kategori,
                approver: plafonCheck.approver,
            },
        };
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
};

// --- DELETE SO ---
const deleteOrder = async (nomor, user) => {
    const loc = await resolveSoLocation(nomor);
    if (!loc) throw new Error("Data SO tidak ditemukan.");

    const table = loc === "new" ? "tsalesorder" : "tspk";
    const prefix = loc === "new" ? "so_" : "spk_";
    const [rows] = await db.query(
        `SELECT ${prefix}tanggal AS tanggal, ${prefix}mppb AS mppb, ${prefix}jumlah_kirim AS jumlah_kirim,
                ${prefix}sal_kode AS sal_kode, user_create
         FROM ${table} WHERE ${prefix}nomor = ?`,
        [nomor],
    );
    if (rows.length === 0) throw new Error("Data SO tidak ditemukan.");
    const data = rows[0];

    if (user && !user.isManager) {
        const userSal = String(user.sales_kode || "").trim().toUpperCase();
        const userKode = String(user.kode || user.nama || "").trim().toUpperCase();
        const soSal = String(data.sal_kode || "").trim().toUpperCase();
        const soCreator = String(data.user_create || "").trim().toUpperCase();

        const isOwner = (userSal && userSal === soSal) || (userKode && userKode === soCreator);
        if (!isOwner) {
            throw new Error("Anda tidak berhak menghapus SO milik sales lain.");
        }
    }

    const zdtClose = await getTanggalTutupBuku();
    if (zdtClose && new Date(data.tanggal) < zdtClose) {
        throw new Error("Transaksi tersebut sudah masuk periode Tutup Buku. Tidak bisa dihapus.");
    }
    if (Number(data.jumlah_kirim || 0) > 0) {
        throw new Error("Sudah ada pengiriman pada SO ini. Tidak bisa dihapus.");
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query(`DELETE FROM tbarang WHERE brg_kode = ?`, [nomor]);

        if (loc === "new") {
            await conn.query(`DELETE FROM tsalesorder_alokasi WHERE soa_so_nomor = ?`, [nomor]);
            await conn.query(`DELETE FROM tsalesorder_kaosan WHERE sok_so_nomor = ?`, [nomor]);
            await conn.query(`DELETE FROM tsalesorder_size WHERE sos_so_nomor = ?`, [nomor]);
            await conn.query(`DELETE FROM tsalesorder WHERE so_nomor = ?`, [nomor]);
        } else {
            await conn.query(`DELETE FROM tspk WHERE spk_nomor = ?`, [nomor]);
        }

        if (data.mppb) {
            await conn.query(
                `UPDATE tmkb_hdr SET mkb_spk_nomor="" WHERE mkb_mppb=? AND mkb_spk_nomor=?`,
                [data.mppb, nomor],
            );
        }
        await conn.commit();
        return true;
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
};

// --- TOGGLE CLOSE / OPEN SO ---
const toggleStatus = async (nomor, alasan, isClose, user) => {
    const loc = await resolveSoLocation(nomor);
    if (!loc) throw new Error("Data SO tidak ditemukan.");

    const table = loc === "new" ? "tsalesorder" : "tspk";
    const prefix = loc === "new" ? "so_" : "spk_";

    const [rows] = await db.query(
        `SELECT ${prefix}tanggal AS tanggal, ${prefix}sal_kode AS sal_kode, user_create, ${prefix}jumlah_kirim AS kirim
         FROM ${table} WHERE ${prefix}nomor = ?`,
        [nomor],
    );
    if (rows.length === 0) throw new Error("Data SO tidak ditemukan.");
    const data = rows[0];

    if (user && !user.isManager) {
        const userSal = String(user.sales_kode || "").trim().toUpperCase();
        const userKode = String(user.kode || user.nama || "").trim().toUpperCase();
        const soSal = String(data.sal_kode || "").trim().toUpperCase();
        const soCreator = String(data.user_create || "").trim().toUpperCase();

        const isOwner = (userSal && userSal === soSal) || (userKode && userKode === soCreator);
        if (!isOwner) {
            throw new Error("Anda tidak berhak mengubah status close SO milik sales lain.");
        }
    }

    const zdtClose = await getTanggalTutupBuku();
    if (zdtClose && new Date(data.tanggal) < zdtClose) {
        throw new Error("Transaksi sudah masuk periode Tutup Buku. Status close tidak bisa diubah.");
    }

    const statusBit = isClose ? 1 : 0;
    const userMod = String(user?.nama || user?.sales_kode || "MOBILE").toUpperCase().slice(0, 10);

    if (loc === "new") {
        await db.query(
            `UPDATE tsalesorder SET so_close = ?, so_close_alasan = ?, user_modified = ?, date_modified = NOW() WHERE so_nomor = ?`,
            [statusBit, alasan || "", userMod, nomor],
        );
    } else {
        await db.query(
            `UPDATE tspk SET spk_close = ?, spk_close_alasan = ?, user_modified = ?, date_modified = NOW() WHERE spk_nomor = ?`,
            [statusBit, alasan || "", userMod, nomor],
        );
    }
};

// --- REQUEST PIN 5 (UBAH / TUTUPBUKU / INVOICE) ---
const requestPin = async (nomor, alasan, userKode) => {
    const loc = await resolveSoLocation(nomor);
    if (!loc) throw new Error("SO tidak ditemukan.");

    const [spk] =
        loc === "new"
            ? await db.query(
                  `SELECT so_nama AS spk_nama, so_tanggal AS spk_tanggal FROM tsalesorder WHERE so_nomor=?`,
                  [nomor],
              )
            : await db.query(
                  `SELECT spk_nama, spk_tanggal FROM tspk WHERE spk_nomor=?`,
                  [nomor],
              );
    if (!spk[0]) throw new Error("Data SPK/SO tidak ditemukan.");

    const [[ppic]] = await db.query(
        `SELECT spk_nomor, spk_close FROM tspk WHERE spk_so_ref = ? AND spk_is_so = 0 LIMIT 1`,
        [nomor],
    );
    const needsPpicApproval = !!ppic && Number(ppic.spk_close) === 1;

    const zdtClose = await getTanggalTutupBuku();
    const needsTutupBukuApproval = !!(
        zdtClose && new Date(spk[0].spk_tanggal) < zdtClose
    );
    const needsInvoiceApproval = !ppic && (await isSoInvoiced(null, nomor, null));

    if (!needsPpicApproval && !needsTutupBukuApproval && !needsInvoiceApproval) {
        throw new Error("SO ini tidak sedang terkena kondisi yang butuh Pengajuan Perubahan Data.");
    }

    const hasApprovedUnused = async (jenis) => {
        const [rows] = await db.query(
            `SELECT pin_urut FROM tspk_pin5
             WHERE pin_trs="SO" AND pin_jenis=? AND pin_nomor=?
               AND pin_acc="Y" AND pin_dipakai=""
             ORDER BY pin_urut DESC LIMIT 1`,
            [jenis, nomor],
        );
        return rows.length > 0;
    };

    const insertPinFor = async (jenis) => {
        const [lastPin] = await db.query(
            `SELECT pin_urut, pin_dipakai FROM tspk_pin5 WHERE pin_trs="SO" AND pin_jenis=? AND pin_nomor=? ORDER BY pin_urut DESC LIMIT 1`,
            [jenis, nomor],
        );
        let urut = 1;
        if (lastPin.length > 0) {
            urut = lastPin[0].pin_dipakai === "" ? lastPin[0].pin_urut : lastPin[0].pin_urut + 1;
        }
        await db.query(
            `INSERT INTO tspk_pin5 (pin_trs, pin_nomor, pin_urut, pin_jenis, pin_tgl_trs, pin_ket, pin_tgl_minta, pin_user_minta, pin_alasan)
             VALUES ("SO", ?, ?, ?, ?, ?, NOW(), ?, ?)
             ON DUPLICATE KEY UPDATE pin_acc="", pin_tgl_minta=NOW(), pin_user_minta=VALUES(pin_user_minta), pin_alasan=VALUES(pin_alasan)`,
            [
                nomor,
                urut,
                jenis,
                spk[0].spk_tanggal,
                spk[0].spk_nama,
                userKode,
                alasan,
            ],
        );
    };

    const jenisdiajukan = [];
    const jenisSudahSiap = [];

    if (needsPpicApproval) {
        if (await hasApprovedUnused("UBAH")) {
            jenisSudahSiap.push("UBAH");
        } else {
            await insertPinFor("UBAH");
            jenisdiajukan.push("UBAH");
        }
    }
    if (needsTutupBukuApproval) {
        if (await hasApprovedUnused("TUTUPBUKU")) {
            jenisSudahSiap.push("TUTUPBUKU");
        } else {
            await insertPinFor("TUTUPBUKU");
            jenisdiajukan.push("TUTUPBUKU");
        }
    }
    if (needsInvoiceApproval) {
        if (await hasApprovedUnused("INVOICE")) {
            jenisSudahSiap.push("INVOICE");
        } else {
            await insertPinFor("INVOICE");
            jenisdiajukan.push("INVOICE");
        }
    }

    return { jenisdiajukan, jenisSudahSiap };
};

// --- GET MEMO DETAIL (FOR PRE-FILLING SO FROM MAP) ---
const getMemoDetail = async (nomor) => {
    const [header] = await db.query(
        `SELECT m.*, DATE_FORMAT(m.mspk_acc_tanggal, '%Y-%m-%d') AS mspk_acc_tanggal,
                e.sal_nama, j.jo_nama, c.cus_nama, c.cus_perfect, p.perush_nama,
                p1.pab_nama AS workshop, p2.pab_nama AS workshop2
         FROM tmemospk m
         LEFT JOIN tsales e ON e.sal_kode = m.mspk_sal_kode
         LEFT JOIN tjenisorder j ON j.jo_kode = m.mspk_jo_kode
         LEFT JOIN tcustomer c ON c.cus_kode = m.mspk_cus_kode
         LEFT JOIN tperusahaan p ON p.perush_kode = m.mspk_perush_kode
         LEFT JOIN tpabrik p1 ON p1.pab_kode = m.mspk_cab
         LEFT JOIN tpabrik p2 ON p2.pab_kode = m.mspk_cab2
         WHERE m.mspk_nomor = ?`,
        [nomor],
    );
    if (header.length === 0) throw new Error("Memo/MAP tidak ditemukan.");

    const [sizes] = await db.query(
        `SELECT mspks_size, mspks_qty, mspks_a, mspks_b
         FROM tmemospk_size
         WHERE mspks_nomor = ? AND mspks_qty > 0`,
        [nomor],
    );

    const pd = await getPdLink(nomor, "", header[0].mspk_lhk_nomor);

    const normalizeKeys = (obj) => {
        if (!obj) return obj;
        return Object.keys(obj).reduce((acc, key) => {
            acc[key.toLowerCase()] = obj[key];
            return acc;
        }, {});
    };

    return {
        header: normalizeKeys(header[0]),
        sizes: sizes.map(normalizeKeys),
        pd,
    };
};

// --- VALIDATE FIELD ---
const validateField = async (type, value, extraParam = "") => {
    if (!value) return { valid: true };

    if (type === "memo") {
        const [memo] = await db.query(
            `SELECT mspk_nomor FROM tmemospk WHERE mspk_nomor = ?`,
            [value],
        );
        if (memo.length === 0) throw new Error("MAP/Memo tsb tidak ada.");

        const [used] = await db.query(
            `SELECT Nomor FROM (
                 SELECT spk_nomor AS Nomor FROM tspk WHERE spk_memo = ?
                 UNION ALL
                 SELECT so_nomor AS Nomor FROM tsalesorder WHERE so_memo = ?
             ) x LIMIT 1`,
            [value, value],
        );
        if (used.length > 0 && used[0].Nomor !== extraParam) {
            return {
                valid: false,
                warn: `MAP tsb sudah dipakai oleh ${used[0].Nomor}. Yakin akan dilanjutkan?`,
            };
        }
        return { valid: true };
    }

    if (type === "mppb") {
        const [mppb] = await db.query(
            `SELECT mpb_approve, mpb_jmlorder FROM tmpb WHERE mpb_nomor = ?`,
            [value],
        );
        if (mppb.length === 0) throw new Error("No.MPPB tsb tidak ada.");
        if (mppb[0].mpb_approve === "N") {
            throw new Error("MPPB tsb belum diapprove oleh PPIC.");
        }
        return { valid: true, data: { jumlah: mppb[0].mpb_jmlorder } };
    }

    if (type === "invdc") {
        const [inv] = await db.query(
            `SELECT SUM(d.invd_jumlah) AS jml
             FROM retail.tinv_hdr h
             INNER JOIN retail.tinv_dtl d ON d.invd_inv_nomor = h.inv_nomor
             WHERE h.inv_nomor = ?`,
            [value],
        );
        if (!inv[0]?.jml) {
            throw new Error("No.Invoice tsb tidak ada atau jumlah kosong.");
        }
        const [used] = await db.query(
            `SELECT Nomor FROM (
                 SELECT spk_nomor AS Nomor FROM tspk WHERE spk_invdc = ?
                 UNION ALL
                 SELECT so_nomor AS Nomor FROM tsalesorder WHERE so_invdc = ?
             ) x LIMIT 1`,
            [value, value],
        );
        if (used.length > 0 && used[0].Nomor !== extraParam) {
            throw new Error(`No.Invoice dari DC tsb sudah dibuatkan SO Nomor: ${used[0].Nomor}`);
        }
        return { valid: true, data: { jumlah: inv[0].jml } };
    }

    if (type === "spklama") {
        const [found] = await db.query(
            `SELECT Nomor FROM (
                 SELECT spk_nomor AS Nomor FROM tspk WHERE spk_aktif = "Y" AND spk_nomor = ?
                 UNION ALL
                 SELECT so_nomor AS Nomor FROM tsalesorder WHERE so_aktif = "Y" AND so_nomor = ?
             ) x LIMIT 1`,
            [value, value],
        );
        if (found.length === 0) {
            throw new Error("SO Lama tsb tidak ada atau tidak aktif.");
        }
        return { valid: true };
    }

    if (type === "customer") {
        const extraOrder = Number(extraParam) || 0;
        const check = await checkPlafonSo(db, value, extraOrder);
        const warnings = [];
        if (check.tunggakan90 > 0) {
            warnings.push(
                `Customer ini memiliki ${check.tunggakan90} Invoice Umum yang menunggak lebih dari 90 hari!`,
            );
        }
        if (check.isOverPlafon) {
            warnings.push(
                `Total piutang + order (Rp ${check.totalBeban.toLocaleString("id-ID")}) melebihi batas plafon (Rp ${check.plafonLimit.toLocaleString("id-ID")})!`,
            );
        }
        return {
            valid: true,
            pin: warnings.length > 0 ? "Y" : "N",
            ...(warnings.length > 0 ? { warn: warnings.join(" ") } : {}),
            plafon: check.plafonLimit,
            sisaPiutang: check.sisaPiutang,
            sisaPlafon: check.sisaPlafon,
            kategori: check.kategori,
            approver: check.approver,
        };
    }

    return { valid: true };
};

const getSpkInformasi = async (divisi) => {
    const [rows] = await db.query(
        `SELECT i_keterangan, i_nilai FROM tspk_informasi WHERE i_divisi = ? ORDER BY i_urut`,
        [divisi],
    );
    const result = { PANJANG: [], LEBAR: [], BAHAN: [], GRAMASI: [], FINISHING: [] };
    rows.forEach((r) => {
        const key = String(r.i_keterangan || "").toUpperCase().replace("SPK_", "");
        if (result[key] !== undefined) result[key].push(r.i_nilai);
    });
    return result;
};

// --- MASTER LOOKUPS FOR SO FORM ---
const getInitSizes = async () => {
    let sizes = [];
    try {
        const [res] = await db.query(
            `SELECT ukuran AS size FROM retail.tukuran WHERE kategori = "" ORDER BY kode`,
        );
        sizes = res;
    } catch (_) {
        try {
            const [res] = await db.query(
                `SELECT ukuran AS size FROM tukuran WHERE kategori = "" ORDER BY kode`,
            );
            sizes = res;
        } catch (_) {
            sizes = [];
        }
    }
    return sizes.map((r) => ({
        size: r.size,
        qty: 0,
        ld: 0,
        pb: 0,
        pl_pendek: 0,
        pl_panjang: 0,
        p_bahu: 0,
        l_lengan: 0,
        l_manset: 0,
        l_pinggang: 0,
        p_celana: 0,
        l_panggul: 0,
        l_paha: 0,
        pesak: 0,
        l_lutut: 0,
        l_bawah: 0,
    }));
};

const getKomponenMaster = async () => {
    const [master] = await db.query(
        `SELECT kode, nama FROM tketkomponen ORDER BY kode`,
    );
    return master.map((k) => ({
        kode: String(k.kode),
        nama: k.nama,
        pakai: false,
        ket: "",
    }));
};

const getKetKomponenGrid = async (nomor) => {
    const [master] = await db.query(
        `SELECT kode, nama FROM tketkomponen ORDER BY kode`,
    );
    const [existing] = await db.query(
        `SELECT skk_kode, skk_ket FROM tspk_ketkomponen WHERE skk_spk = ?`,
        [nomor],
    );
    return master.map((k) => {
        const found = existing.find((e) => String(e.skk_kode) === String(k.kode));
        return {
            kode: String(k.kode),
            nama: k.nama,
            pakai: !!found,
            ket: found ? found.skk_ket : "",
        };
    });
};

const JO_KATEGORI = {
    BB: "ATASAN",
    BU: "ATASAN",
    JK: "ATASAN",
    JS: "ATASAN",
    KK: "ATASAN",
    KO: "ATASAN",
    KS: "ATASAN",
    CL: "BAWAHAN",
    WP: "WEARPACK",
};

const getStandarUkuran = async (joKode, varian = "STANDAR") => {
    const jo = String(joKode || "").toUpperCase();
    const kategori = JO_KATEGORI[jo] || "ATASAN";
    const kategoriList = kategori === "WEARPACK" ? ["ATASAN", "BAWAHAN"] : [kategori];

    const allSizes = await getInitSizes();
    const placeholders = kategoriList.map(() => "?").join(",");
    let standar = [];
    try {
        const [rows] = await db.query(
            `SELECT * FROM retail.tukuran_standar WHERE ts_kategori IN (${placeholders}) AND ts_varian = ?`,
            [...kategoriList, varian],
        );
        standar = rows;
    } catch (_) {
        try {
            const [rows] = await db.query(
                `SELECT * FROM tukuran_standar WHERE ts_kategori IN (${placeholders}) AND ts_varian = ?`,
                [...kategoriList, varian],
            );
            standar = rows;
        } catch (_) {
            standar = [];
        }
    }

    const standarMap = {};
    for (const row of standar) {
        if (!standarMap[row.ts_ukuran]) standarMap[row.ts_ukuran] = {};
        Object.assign(standarMap[row.ts_ukuran], row);
    }

    return allSizes.map((s) => {
        const d = standarMap[s.size] || {};
        return {
            size: s.size,
            adaStandar: !!standarMap[s.size],
            qty: 0,
            ld: Number(d.ts_ld || 0),
            pb: Number(d.ts_pb || 0),
            pl_pendek: Number(d.ts_pl_pendek || 0),
            pl_panjang: Number(d.ts_pl_panjang || 0),
            p_bahu: Number(d.ts_p_bahu || 0),
            l_lengan: Number(d.ts_l_lengan || 0),
            l_manset: Number(d.ts_l_manset || 0),
            l_pinggang: Number(d.ts_l_pinggang || 0),
            p_celana: Number(d.ts_p_celana || 0),
            l_panggul: Number(d.ts_l_panggul || 0),
            l_paha: Number(d.ts_l_paha || 0),
            pesak: Number(d.ts_pesak || 0),
            l_lutut: Number(d.ts_l_lutut || 0),
            l_bawah: Number(d.ts_l_bawah || 0),
        };
    });
};

const getKatalogCustomer = async (
    cusKode,
    divisi = "",
    keyword = "",
    page = 1,
    limit = 20,
) => {
    const offset = (Number(page) - 1) * Number(limit);
    let whereBase = `WHERE s.so_cus_kode = ? AND s.so_aktif = 'Y' AND s.so_divisi NOT IN (3, 6)`;
    const baseParams = [cusKode];
    if (divisi && divisi !== "SEMUA") {
        whereBase += ` AND LEFT(s.so_divisi, 1) = ?`;
        baseParams.push(String(divisi).charAt(0));
    }
    if (keyword) {
        whereBase += ` AND (s.so_nama LIKE ? OR s.so_nomor LIKE ?)`;
        baseParams.push(`%${keyword}%`, `%${keyword}%`);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total FROM tsalesorder s ${whereBase}`,
        baseParams,
    );
    const [rows] = await db.query(
        `SELECT
            s.so_nomor AS nomor,
            s.so_nama AS nama,
            DATE_FORMAT(s.so_tanggal, '%d-%b-%Y') AS tanggal_pesanan,
            s.so_tanggal AS spk_tanggal,
            s.so_jumlah AS jumlah,
            s.so_memo AS memo,
            s.so_harga AS harga,
            s.so_kain AS kain,
            s.so_ukuran AS ukuran,
            s.so_finishing AS finishing,
            s.so_keterangan AS keterangan,
            s.so_cab AS cab,
            s.so_divisi AS divisi,
            s.so_statuskerja AS statuskerja,
            j.jo_nama AS jenis_order,
            p.perush_nama AS perusahaan
         FROM tsalesorder s
         LEFT JOIN tjenisorder j ON j.jo_kode = s.so_jo_kode
         LEFT JOIN tperusahaan p ON p.perush_kode = s.so_perush_kode
         ${whereBase}
         ORDER BY s.so_tanggal DESC
         LIMIT ? OFFSET ?`,
        [...baseParams, Number(limit), Number(offset)],
    );
    return { items: rows, total };
};

const getDatelineLimits = async (divisi, joKode, kepentingan, cabKaos, userKode = "") => {
    const divStr = String(divisi).charAt(0);
    const joStr = String(joKode || "").toUpperCase();
    const [rows] = await db.query(
        `SELECT * FROM tspk_kepentingan WHERE kepentingan = ?`,
        [kepentingan],
    );
    let minHari = 0;
    let maxHari = 0;
    let isKebal = false;
    if (rows.length > 0) {
        const rules = rows[0];
        if (divStr === "1") {
            minHari = Number(rules.spanduk1) || 0;
            maxHari = Number(rules.spanduk2) || 0;
        } else if (divStr === "5") {
            minHari = Number(rules.mmt1) || 0;
            maxHari = Number(rules.mmt2) || 0;
        } else if (divStr === "3") {
            const isPengerjaan = ["BR", "SB", "SD", "PL", "DP", "TG", "PM"].some((sub) =>
                joStr.includes(sub),
            );
            if (isPengerjaan) {
                minHari = Number(rules.kaosan1sb) || 0;
                maxHari = Number(rules.kaosan2sb) || 0;
                let resolvedCabKaos = String(cabKaos || "").trim();
                if (!resolvedCabKaos && userKode) {
                    try {
                        const [uRows] = await db.query(
                            `SELECT user_cabkaos FROM tuser WHERE user_kode = ? LIMIT 1`,
                            [userKode],
                        );
                        resolvedCabKaos = String(uRows[0]?.user_cabkaos || "").trim();
                    } catch (_) {
                        resolvedCabKaos = "";
                    }
                }
                if (resolvedCabKaos && resolvedCabKaos !== "KDC") {
                    isKebal = true;
                }
            } else {
                minHari = Number(rules.kaosan1) || 0;
                maxHari = Number(rules.kaosan2) || 0;
            }
        } else if (divStr === "4" || divStr === "6") {
            if (joStr === "KS") {
                minHari = 0;
                maxHari = 30;
            } else {
                minHari = Number(rules.garmen1) || 0;
                maxHari = Number(rules.garmen2) || 0;
            }
        }
    }
    return { minHari, maxHari, isKebal };
};

const checkHakTopUrgent = async (cusKode, divisi) => {
    const divStr = String(divisi).charAt(0);
    const currentYear = new Date().getFullYear();
    const omzetTahunIni = await getOmzet(cusKode, currentYear, 0);
    const omzetTahunLalu = await getOmzet(cusKode, currentYear, 1);
    if (omzetTahunIni > 250_000_000 || omzetTahunLalu > 100_000_000) {
        return true;
    }
    const [rows] = await db.query(
        `SELECT cus_prioritas, cus_spanduk, cus_garmen, cus_mmt FROM tcustomer WHERE Cus_kode = ?`,
        [cusKode],
    );
    if (rows.length > 0) {
        const c = rows[0];
        if (c.cus_prioritas === "Y") {
            if (divStr === "1" && c.cus_spanduk === "Y") return true;
            if (divStr === "5" && c.cus_mmt === "Y") return true;
            if ((divStr === "4" || divStr === "6") && c.cus_garmen === "Y") return true;
        }
    }
    return false;
};

const getSizes = async (nomor) => {
    const [newRows] = await db.query(
        `SELECT z.sos_so_nomor AS Nomor, z.sos_size AS Size, z.sos_qty AS Qty,
                IFNULL((SELECT SUM(d.stbjd_jumlah) FROM tstbj_dtl d WHERE d.stbjd_spk_nomor=z.sos_so_nomor AND d.stbjd_size=z.sos_size), 0) AS Stbj,
                (z.sos_qty - IFNULL((SELECT SUM(d.stbjd_jumlah) FROM tstbj_dtl d WHERE d.stbjd_spk_nomor=z.sos_so_nomor AND d.stbjd_size=z.sos_size), 0)) AS Kurang
         FROM tsalesorder_size z
         WHERE z.sos_so_nomor = ?
         ORDER BY z.sos_size`,
        [nomor],
    );
    if (newRows.length > 0) return newRows;

    const [legacyRows] = await db.query(
        `SELECT z.spks_nomor AS Nomor, z.spks_size AS Size, z.spks_qty AS Qty,
                IFNULL((SELECT SUM(d.stbjd_jumlah) FROM tstbj_dtl d WHERE d.stbjd_spk_nomor=z.spks_nomor AND d.stbjd_size=z.spks_size), 0) AS Stbj,
                (z.spks_qty - IFNULL((SELECT SUM(d.stbjd_jumlah) FROM tstbj_dtl d WHERE d.stbjd_spk_nomor=z.spks_nomor AND d.stbjd_size=z.spks_size), 0)) AS Kurang
         FROM tspk_size z
         WHERE z.spks_nomor = ?
         ORDER BY z.spks_size`,
        [nomor],
    );
    return legacyRows;
};

const getRepeatDetail = async (nomor) => {
    const detail = await getDetail(nomor);
    return {
        header: detail.header,
        dtlKaosan: detail.dtlKaosan,
        dtlSize: detail.dtlSize,
        komponen: detail.komponen,
    };
};

const processImage = async (tempFilePath, cabang, spkNomor, type = "MAIN") => {
    if (!fs.existsSync(tempFilePath)) {
        throw new Error("File sumber sementara tidak ditemukan.");
    }
    cabang = assertSafeSegment(cabang || "HO-", "Cabang");
    spkNomor = assertSafeSegment(spkNomor, "Nomor SO");
    const finalFileName = type === "ACC" ? `${spkNomor}-acc.jpg` : `${spkNomor}.jpg`;
    const branchFolderPath = path.join(getPublicImageDir(), cabang || "HO-");
    if (!fs.existsSync(branchFolderPath)) {
        fs.mkdirSync(branchFolderPath, { recursive: true });
    }
    const finalPath = path.join(branchFolderPath, finalFileName);
    try {
        await sharp(tempFilePath)
            .flatten({ background: { r: 255, g: 255, b: 255 } })
            .toFormat("jpeg")
            .jpeg({ quality: 80 })
            .toFile(finalPath);
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        return finalFileName;
    } catch (error) {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        throw new Error(`Gagal memproses gambar ke format JPG: ${error.message}`);
    }
};

const getPrintData = async (nomor) => {
    const loc = await resolveSoLocation(nomor);
    if (!loc) return null;

    if (loc === "new") {
        const [rows] = await db.query(
            `SELECT s.*, j.jo_nama, a.sal_nama, p.perush_nama, c.cus_nama, c.cus_perfect,
                    d.divisi AS Divisi,
                    DATE_FORMAT(s.so_tanggal, '%d-%b-%Y') AS tgl_formatted,
                    DATE_FORMAT(s.so_dateline, '%d-%b-%Y') AS dateline_formatted
             FROM tsalesorder s
             LEFT JOIN tjenisorder j ON s.so_jo_kode = j.jo_kode
             LEFT JOIN tsales a ON s.so_sal_kode = a.sal_kode
             LEFT JOIN tperusahaan p ON s.so_perush_kode = p.perush_kode
             LEFT JOIN tcustomer c ON s.so_cus_kode = c.cus_kode
             LEFT JOIN tdivisi d ON d.kode = s.so_divisi
             WHERE s.so_nomor = ?`,
            [nomor],
        );
        if (rows.length === 0) return null;
        const out = mapSoHeaderRow(rows[0]);
        out.sizes = await getSizes(nomor);
        return out;
    }

    const [rows] = await db.query(
        `SELECT s.*, j.jo_nama, a.sal_nama, p.perush_nama, c.cus_nama, c.cus_perfect,
                d.divisi AS Divisi,
                DATE_FORMAT(s.spk_tanggal, '%d-%b-%Y') AS tgl_formatted,
                DATE_FORMAT(s.spk_dateline, '%d-%b-%Y') AS dateline_formatted
         FROM tspk s
         LEFT JOIN tjenisorder j ON s.spk_jo_kode = j.jo_kode
         LEFT JOIN tsales a ON s.spk_sal_kode = a.sal_kode
         LEFT JOIN tperusahaan p ON s.spk_perush_kode = p.perush_kode
         LEFT JOIN tcustomer c ON s.spk_cus_kode = c.cus_kode
         LEFT JOIN tdivisi d ON d.kode = s.spk_divisi
         WHERE s.spk_nomor = ?`,
        [nomor],
    );
    if (rows.length === 0) return null;
    rows[0].sizes = await getSizes(nomor);
    return rows[0];
};

module.exports = {
    getTanggalTutupBuku,
    generateNomor,
    getBrowseList,
    getDetail,
    saveData,
    deleteOrder,
    toggleStatus,
    requestPin,
    getMemoDetail,
    validateField,
    getDatelineLimits,
    checkHakTopUrgent,
    getInitSizes,
    getStandarUkuran,
    getKomponenMaster,
    getSpkInformasi,
    getKatalogCustomer,
    getSizes,
    getRepeatDetail,
    processImage,
    getPrintData,
};
