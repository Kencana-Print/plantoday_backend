const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const db = require("../config/dbPenawaran");
const { getPublicImageDir } = require("../middleware/smartImageMiddleware");
const { buildImageUrl, assertSafeSegment } = require("../utils/signedImage");
const {
    assertDocumentEditable,
    resolveUploadCabang,
} = require("../utils/documentEditGuard");

const safeNum = (val) => {
    const parsed = parseFloat(String(val || "").replace(/,/g, ""));
    return isNaN(parsed) ? 0 : parsed;
};

// --- CEK DUPLIKAT NAMA PEKERJAAN ---
const checkDuplikatNama = async (nama, divisi, cusKode, excludeNomor = "") => {
    let query = `
        SELECT mspk_nomor, mspk_tanggal, mspk_jo_kode,
               DATE_FORMAT(mspk_tanggal, '%d-%b-%Y') AS tgl_formatted
        FROM tmemospk
        WHERE mspk_nama = ?
          AND mspk_divisi = ?
          AND mspk_cus_kode = ?
          AND mspk_aktif = 'Y'
          AND mspk_revisi = 'N'
    `;
    const params = [nama, divisi, cusKode];
    if (excludeNomor) {
        query += ` AND mspk_nomor <> ?`;
        params.push(excludeNomor);
    }
    query += ` ORDER BY mspk_tanggal DESC LIMIT 5`;
    const [rows] = await db.query(query, params);
    return rows;
};

// --- LOOKUP DIVISI, JENIS ORDER, PABRIK/WORKSHOP ---
const getDivisi = async () => {
    const [rows] = await db.query(
        `SELECT kode, divisi AS nama FROM tdivisi WHERE kode NOT IN (0, 3, 6) ORDER BY kode`,
    );
    return rows;
};

const getJenisOrder = async (divisi = "") => {
    let whereClause = "";
    const params = [];
    if (divisi) {
        const divStr = String(divisi).charAt(0);
        if (divStr === "3") {
            whereClause = "WHERE jo_divisi IN (3, 4, 6)";
        } else if (divStr === "4" || divStr === "6") {
            whereClause = "WHERE jo_divisi = 4";
        } else {
            whereClause = "WHERE jo_divisi = ?";
            params.push(divStr);
        }
    }
    const query = `SELECT jo_kode AS kode, jo_nama AS nama FROM tjenisorder ${whereClause} ORDER BY jo_kode ASC`;
    const [rows] = await db.query(query, params);
    return rows;
};

const getPabrik = async () => {
    const [rows] = await db.query(
        `SELECT pab_kode AS kode, pab_nama AS nama, pab_alamat AS alamat FROM tpabrik ORDER BY pab_kode`,
    );
    return rows;
};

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

// --- GENERATE NOMOR MAP ---
const generateNomor = async (connOrDb, perushKode, joKode) => {
    const query = `
        SELECT IFNULL(MAX(CAST(SUBSTR(mspk_nomor, 11, 6) AS UNSIGNED)), 0) AS max_val
        FROM tmemospk
        WHERE mspk_perush_kode = ? AND mspk_jo_kode = ?
    `;
    const [[row]] = await (connOrDb || db).query(query, [perushKode, joKode]);
    const nextNum = 1000000 + parseInt(row?.max_val || 0, 10) + 1;
    const numStr = String(nextNum).slice(-6);
    return `MAP-${perushKode}-${joKode}-${numStr}`;
};

// --- INIT GRIDS (SIZES & KOMPONEN) ---
const getInitGrids = async () => {
    let sizes = [];
    try {
        const [res] = await db.query(
            `SELECT kode, ukuran FROM retail.tukuran WHERE kategori = '' ORDER BY CAST(kode AS UNSIGNED)`,
        );
        sizes = res;
    } catch (_) {
        try {
            const [res] = await db.query(
                `SELECT kode, ukuran FROM tukuran ORDER BY CAST(kode AS UNSIGNED)`,
            );
            sizes = res;
        } catch (_) {
            sizes = [];
        }
    }
    const seenSizes = new Set();
    const formattedSizes = [];
    for (const s of sizes) {
        const sizeName = String(s.ukuran || "").trim();
        if (!sizeName || seenSizes.has(sizeName)) continue;
        seenSizes.add(sizeName);
        formattedSizes.push({
            no: String(100 + parseInt(s.kode)).slice(-2),
            size: sizeName,
            qty: 0,
            lb: 0,
            pb: 0,
        });
    }

    let komponen = [];
    try {
        const [res] = await db.query(
            `SELECT kode, nama FROM tketkomponen ORDER BY kode`,
        );
        komponen = res;
    } catch (_) {
        komponen = [];
    }
    const formattedKomponen = komponen.map((k) => ({
        kode: String(k.kode),
        nama: k.nama,
        pakai: false,
        ket: "",
    }));

    return { sizes: formattedSizes, komponen: formattedKomponen };
};

// --- SPK INFORMASI PER DIVISI ---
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

// --- LOAD DATA DARI PERMINTAAN HARGA ---
const loadMintaHarga = async (nomor) => {
    const query = `
        SELECT h.*, v.divisi, s.sal_nama, c.cus_nama, c.cus_perfect 
        FROM tmintaharga h
        LEFT JOIN tdivisi v ON h.mh_divisi = v.kode
        LEFT JOIN tsales s ON s.sal_kode = h.mh_sal_kode
        LEFT JOIN tcustomer c ON c.cus_kode = h.mh_cus_kode
        WHERE h.mh_nomor = ? AND h.mh_status <> "BELUM"
    `;
    const [rows] = await db.query(query, [nomor]);
    if (rows.length === 0) throw new Error("Data Minta Harga tidak ditemukan atau berstatus BELUM.");
    return rows[0];
};

// --- GET NOPO STATUS ---
const getNoPoStatus = async (nomor) => {
    const [rows] = await db.query(
        `SELECT pin_acc, pin_dipakai FROM tspk_pin5 
         WHERE pin_trs = "MAP" AND pin_jenis = "NOPO" AND pin_nomor = ? 
         ORDER BY pin_urut DESC LIMIT 1`,
        [nomor],
    );
    if (rows.length === 0) return "NONE";
    const p = rows[0];
    if (p.pin_acc === "Y" && p.pin_dipakai === "") return "ACC";
    if (p.pin_acc === "N") return "TOLAK";
    if (p.pin_acc === "" && p.pin_dipakai === "") return "WAIT";
    return "NONE";
};

// --- SYNC NO-PO APPROVAL WORKFLOW ---
const syncNoPoApproval = async (conn, nomor, data, userKode) => {
    if (String(data.Divisi).charAt(0) === "3") {
        await conn.query(
            `DELETE FROM tspk_pin5 WHERE pin_trs = "MAP" AND pin_jenis = "NOPO" AND pin_nomor = ? AND pin_dipakai = ""`,
            [nomor],
        );
        return false;
    }

    const isKosong = !data.NomorPO || String(data.NomorPO).trim() === "";
    if (isKosong) {
        const [existingPin] = await conn.query(
            `SELECT pin_urut, pin_acc, pin_dipakai FROM tspk_pin5
             WHERE pin_trs = "MAP" AND pin_jenis = "NOPO" AND pin_nomor = ?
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
            urut = existingPin[0].pin_dipakai
                ? existingPin[0].pin_urut + 1
                : existingPin[0].pin_urut;
        }

        await conn.query(
            `INSERT INTO tspk_pin5
                (pin_trs, pin_jenis, pin_nomor, pin_urut, pin_tgl_trs, pin_ket, pin_tgl_minta, pin_user_minta)
             VALUES ("MAP", "NOPO", ?, ?, ?, ?, NOW(), ?)
             ON DUPLICATE KEY UPDATE
                pin_tgl_trs = VALUES(pin_tgl_trs),
                pin_ket = VALUES(pin_ket),
                pin_acc = "",
                pin_tgl_minta = NOW(),
                pin_user_minta = VALUES(pin_user_minta)`,
            [
                nomor,
                urut,
                data.Tanggal,
                "MAP dibuat/diubah tanpa Nomor PO",
                userKode,
            ],
        );
        return true;
    }

    await conn.query(
        `DELETE FROM tspk_pin5
         WHERE pin_trs = "MAP" AND pin_jenis = "NOPO" AND pin_nomor = ? AND pin_dipakai = ""`,
        [nomor],
    );
    return false;
};

// --- COPY ATTACHMENTS FOR REVISION ---
const copyLampiranFromReferensi = (cabang, nomorLama, nomorBaru) => {
    const folderPath = path.join(
        getPublicImageDir(),
        cabang || "HO-",
        "map",
    );

    const tryCopy = (suffix, ext) => {
        const srcName = `${nomorLama}${suffix}.${ext}`;
        const destName = `${nomorBaru}${suffix}.${ext}`;
        const srcPath = path.join(folderPath, srcName);
        const destPath = path.join(folderPath, destName);
        try {
            if (fs.existsSync(srcPath)) {
                fs.copyFileSync(srcPath, destPath);
                return true;
            }
        } catch (_) {}
        return false;
    };

    tryCopy("", "jpg");
    if (!tryCopy("-po", "jpg")) {
        if (!tryCopy("-po", "pdf")) {
            tryCopy("-email", "jpg");
        }
    }
    tryCopy("-acc", "jpg");
};

// --- PROCESS IMAGE / PDF ATTACHMENT ---
// Folder tujuan diambil dari dokumen di database, bukan dari kiriman klien.
const getUploadCabang = async (nomor, user) => {
    const [[row]] = await db.query(
        `SELECT mspk_cab AS cabang, mspk_sal_kode AS salesKode, user_create AS userCreate FROM tmemospk WHERE mspk_nomor = ? LIMIT 1`,
        [nomor],
    );
    return resolveUploadCabang("MAP", row, user);
};

const processImage = async (tempFilePath, cabang, type, mapNomor, mimetype) => {
    if (!fs.existsSync(tempFilePath)) {
        throw new Error("File sumber sementara tidak ditemukan.");
    }

    cabang = assertSafeSegment(cabang || "HO-", "Cabang");
    mapNomor = assertSafeSegment(mapNomor, "Nomor MAP");

    const isPdf = mimetype === "application/pdf";
    const ext = isPdf ? "pdf" : "jpg";

    let finalFileName;
    if (type === "PO") finalFileName = `${mapNomor}-po.${ext}`;
    else if (type === "ACC") finalFileName = `${mapNomor}-acc.jpg`;
    else finalFileName = `${mapNomor}.jpg`;

    const branchFolderPath = path.join(
        getPublicImageDir(),
        cabang || "HO-",
        "map",
    );
    if (!fs.existsSync(branchFolderPath)) {
        fs.mkdirSync(branchFolderPath, { recursive: true });
    }
    const finalPath = path.join(branchFolderPath, finalFileName);

    try {
        if (isPdf) {
            fs.copyFileSync(tempFilePath, finalPath);
            if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        } else {
            await sharp(tempFilePath)
                .flatten({ background: { r: 255, g: 255, b: 255 } })
                .toFormat("jpeg")
                .jpeg({ quality: 80 })
                .toFile(finalPath);
            if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        }
        return finalFileName;
    } catch (e) {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        throw new Error(`Gagal memproses file ${type}: ${e.message}`);
    }
};

// --- GET BROWSE LIST ---
const getBrowseList = async ({
    managerRole,
    authSalesKode,
    startDate,
    endDate,
    search = "",
    cabang = "",
    divisi = "",
    canLihatCus = true,
    canLihatHarga = true,
}) => {
    let params = [`${startDate} 00:00:00`, `${endDate} 23:59:59`];
    let whereClause = `WHERE x.mspk_tanggal >= ? AND x.mspk_tanggal <= ? AND x.mspk_divisi NOT IN (3, 6)`;

    if (!managerRole && authSalesKode) {
        whereClause += ` AND x.mspk_sal_kode = ?`;
        params.push(authSalesKode);
    }

    if (cabang && cabang !== "ALL") {
        whereClause += ` AND x.mspk_cab = ?`;
        params.push(cabang);
    }

    if (divisi && divisi !== "ALL") {
        whereClause += ` AND x.mspk_divisi = ?`;
        params.push(divisi);
    }

    if (search) {
        const like = `%${search}%`;
        whereClause += ` AND (x.mspk_nomor LIKE ? OR x.mspk_nama LIKE ? OR c.cus_nama LIKE ? OR s.sal_nama LIKE ?)`;
        params.push(like, like, like, like);
    }

    const custCol = canLihatCus ? "c.cus_nama AS Customer," : "'' AS Customer,";
    const hargaCol = canLihatHarga
        ? "x.mspk_harga AS Harga, x.mspk_hargariil AS HargaRiil, (IFNULL(x.mspk_harga, 0) * IFNULL(x.mspk_rencana_order, 0)) AS Nominal,"
        : "NULL AS Harga, NULL AS HargaRiil, NULL AS Nominal,";

    const query = `
        SELECT 
            x.mspk_nomor AS Nomor,
            x.user_create AS MO,
            x.mspk_cmo AS CMO,
            DATE_FORMAT(x.mspk_tanggal, '%Y-%m-%d') AS Tanggal,
            DATE_FORMAT(x.mspk_dateline, '%Y-%m-%d') AS Dateline,
            IFNULL(DATE_FORMAT(k.tgl_bast, '%Y-%m-%d'), '') AS TglBast,
            IFNULL(DATEDIFF(k.tgl_bast, x.mspk_tanggal), 0) AS SelisihBastMap,
            IF(k.date_create IS NULL, 'BELUM', 'SUDAH') AS Berita_Acara,
            d.divisi AS Divisi,
            x.mspk_divisi AS DivisiKode,
            x.mspk_cab AS Cab,
            x.mspk_workshop AS Workshop,
            CONCAT(x.mspk_cab2, ' ', x.mspk_workshop2) AS WorkshopSPK,
            x.mspk_aktif AS Aktif,
            x.mspk_nama AS Nama,
            (SELECT sjd_sj_nomor FROM tsj_dtl_memo INNER JOIN tsj_hdr_memo ON sj_nomor = sjd_sj_nomor WHERE sjd_mspk_nomor = x.mspk_nomor ORDER BY sj_tanggal DESC LIMIT 1) AS Surat_Jalan,
            x.mspk_ukuran AS Ukuran,
            x.mspk_panjang AS Panjang,
            x.mspk_lebar AS Lebar,
            x.mspk_gramasi AS Gramasi,
            ROUND(
                IF(x.mspk_divisi = 1,
                    (IFNULL(x.mspk_panjang, 0) * IF(IFNULL(x.mspk_rencana_order, 0) > 0, x.mspk_rencana_order, IFNULL(x.mspk_jumlah, 0))),
                    IF(x.mspk_divisi = 5,
                        (IFNULL(x.mspk_panjang, 0) * IFNULL(x.mspk_lebar, 0) * IF(IFNULL(x.mspk_rencana_order, 0) > 0, x.mspk_rencana_order, IFNULL(x.mspk_jumlah, 0))),
                        IF(IFNULL(x.mspk_rencana_order, 0) > 0, x.mspk_rencana_order, IFNULL(x.mspk_jumlah, 0))
                    )
                ), 2
            ) AS QtyPesanan,
            x.mspk_kain AS Kain,
            x.mspk_finishing AS Finishing,
            x.mspk_jumlah AS Jumlah,
            x.mspk_jumlah_kirim AS Kirim,
            ${custCol}
            x.mspk_rencana_order AS Rencana,
            x.mspk_tipe AS Tipe,
            ${hargaCol}
            s.sal_nama AS Salesman,
            DATE_FORMAT(x.date_create, '%Y-%m-%d %H:%i:%s') AS Created,
            x.mspk_revisi_no AS Revisi,
            x.mspk_referensi AS NoReferensi,
            x.mspk_mh_nomor AS MhNomor,
            x.mspk_nomor_po AS NomorPO,
            IF(x.mspk_estimasijadi = '1899-12-30', '', DATE_FORMAT(x.mspk_estimasijadi, '%Y-%m-%d')) AS EstimasiJadi,
            x.mspk_close AS CloseStatus,
            IFNULL(
                (SELECT so_nomor FROM tsalesorder WHERE so_memo = CONVERT(x.mspk_nomor USING utf8mb4) ORDER BY so_tanggal DESC LIMIT 1),
                (SELECT spk_nomor FROM tspk WHERE spk_memo = x.mspk_nomor ORDER BY spk_tanggal DESC LIMIT 1)
            ) AS SPK,
            IFNULL((
                SELECT IF(pin_acc = '' AND pin_dipakai = '', 'WAIT', IF(pin_acc = 'Y' AND pin_dipakai = '', 'ACC', IF(pin_acc = 'Y' AND pin_dipakai = 'Y', '', IF(pin_acc = 'N', 'TOLAK', ''))))
                FROM tspk_pin5 WHERE pin_trs = 'MAP' AND pin_jenis != 'NOPO' AND pin_nomor = x.mspk_nomor ORDER BY pin_urut DESC LIMIT 1
            ), '') AS Ngedit,
            x.mspk_newdesign AS Design_Baru,
            x.mspk_designdone AS Design_Done,
            x.mspk_keterangan AS Keterangan,
            x.mspk_acc_customer AS AccCustomer,
            DATE_FORMAT(x.mspk_acc_tanggal, '%Y-%m-%d') AS AccTanggal
        FROM tmemospk x
        LEFT JOIN tcustomer c ON x.mspk_cus_kode = c.cus_kode
        LEFT JOIN tsales s ON x.mspk_sal_kode = s.sal_kode
        LEFT JOIN tdivisi d ON d.kode = x.mspk_divisi
        LEFT JOIN (
            SELECT mspk_nomor,
                   MAX(IFNULL(date_modify, date_create)) AS tgl_bast,
                   MIN(date_create) AS date_create
            FROM tkesesuaianmap
            WHERE kode_sesuai = 1
            GROUP BY mspk_nomor
        ) k ON k.mspk_nomor = x.mspk_nomor
        ${whereClause}
        ORDER BY x.mspk_tanggal DESC, x.mspk_nomor DESC
    `;

    const [rows] = await db.query(query, params);
    return rows;
};

// --- GET DETAIL MAP BY NOMOR ---
const getById = async (nomor) => {
    const query = `
        SELECT m.*,
               c.cus_nama, c.cus_perfect,
               j.jo_nama,
               s.sal_nama,
               p.perush_nama,
               m.mspk_statuskerja AS mspk_status_kerja,
               m.mspk_kain AS mspk_bahan,
               m.mspk_nomor_po AS mspk_po,
               m.mspk_revisi_note AS mspk_ket_revisi,
               m.mspk_cmo AS mspk_cmo_user,
               m.mspk_referensi AS mspk_spk_lama,
               ROUND(IFNULL(m.mspk_harga, 0) * IFNULL(m.mspk_rencana_order, 0), 2) AS mspk_nominal,
               IFNULL((
                   SELECT k.mspk_nomor
                   FROM tkesesuaianmap k
                   WHERE k.mspk_nomor = m.mspk_nomor AND k.kode_sesuai = 1
                   LIMIT 1
               ), '') AS mspk_bast,
               IFNULL((
                   SELECT sjd_sj_nomor
                   FROM tsj_dtl_memo
                   INNER JOIN tsj_hdr_memo ON sj_nomor = sjd_sj_nomor
                   WHERE sjd_mspk_nomor = m.mspk_nomor
                   ORDER BY sj_tanggal DESC
                   LIMIT 1
               ), '') AS mspk_surat_jalan,
               IFNULL(
                   (SELECT so_nomor FROM tsalesorder WHERE so_memo = CONVERT(m.mspk_nomor USING utf8mb4) ORDER BY so_tanggal DESC LIMIT 1),
                   (SELECT spk_nomor FROM tspk WHERE spk_memo = m.mspk_nomor ORDER BY spk_tanggal DESC LIMIT 1)
               ) AS spk_nomor,
               d.divisi AS Divisi
        FROM tmemospk m
        LEFT JOIN tcustomer c ON m.mspk_cus_kode = c.cus_kode
        LEFT JOIN tjenisorder j ON m.mspk_jo_kode = j.jo_kode
        LEFT JOIN tsales s ON m.mspk_sal_kode = s.sal_kode
        LEFT JOIN tperusahaan p ON m.mspk_perush_kode = p.perush_kode
        LEFT JOIN tdivisi d ON d.kode = m.mspk_divisi
        WHERE m.mspk_nomor = ?
    `;
    const [rows] = await db.query(query, [nomor]);
    if (rows.length === 0) return null;
    const data = rows[0];

    // Load Sizes
    const [spkSizes] = await db.query(
        `SELECT * FROM tmemospk_size WHERE mspks_nomor = ?`,
        [nomor],
    );
    const grids = await getInitGrids();
    data.Sizes = grids.sizes.map((sz) => {
        const found = spkSizes.find((s) => s.mspks_size === sz.size);
        if (found) {
            return {
                ...sz,
                qty: Number(found.mspks_qty || 0),
                lb: Number(found.mspks_a || 0),
                pb: Number(found.mspks_b || 0),
            };
        }
        return sz;
    });

    // Load Komponen
    const [spkKomp] = await db.query(
        `SELECT * FROM tmemospk_ketkomponen WHERE mkk_spk = ?`,
        [nomor],
    );
    data.Komponen = grids.komponen.map((k) => {
        const found = spkKomp.find((s) => s.mkk_kode === k.kode);
        if (found) {
            return { ...k, pakai: true, ket: found.mkk_ket };
        }
        return k;
    });

    // Status Approval (PIN 5)
    const [pinRows] = await db.query(
        `SELECT pin_urut, pin_acc, pin_dipakai FROM tspk_pin5 WHERE pin_trs = "MAP" AND pin_jenis != "NOPO" AND pin_nomor = ? ORDER BY pin_urut DESC LIMIT 1`,
        [nomor],
    );
    data.StatusEdit = "";
    data.UrutPin = 0;
    if (pinRows.length > 0) {
        const pin = pinRows[0];
        data.UrutPin = pin.pin_urut;
        if (pin.pin_acc === "" && pin.pin_dipakai === "") data.StatusEdit = "WAIT";
        else if (pin.pin_acc === "Y" && pin.pin_dipakai === "") data.StatusEdit = "ACC";
        else if (pin.pin_acc === "N") data.StatusEdit = "TOLAK";
    }

    // Tutup Buku
    const zdtClose = await getTanggalTutupBuku();
    const tglDokumen = new Date(data.mspk_tanggal);
    data.isTutupBuku = false;
    if (zdtClose && tglDokumen < zdtClose && data.StatusEdit !== "ACC") {
        data.isTutupBuku = true;
    }

    data.nopo_acc = await getNoPoStatus(nomor);

    // Format dates to YYYY-MM-DD (local date, avoiding UTC shift)
    const formatDate = (val) => {
        if (!val) return "";
        if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
            return val.trim().slice(0, 10);
        }
        try {
            const d = new Date(val);
            if (isNaN(d.getTime())) return "";
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, "0");
            const day = String(d.getDate()).padStart(2, "0");
            return `${y}-${m}-${day}`;
        } catch (_) {
            return "";
        }
    };

    const rawTgl = data.mspk_tanggal ?? data.Mspk_Tanggal ?? data.Tanggal;
    const rawDateline = data.mspk_dateline ?? data.Mspk_dateline ?? data.DateLine;
    const rawTglPo = data.mspk_tgl_po ?? data.TglPO;
    const rawAccTgl = data.mspk_acc_tanggal ?? data.AccTanggal;
    const rawCreated = data.date_create ?? data.Created;

    data.Tanggal = formatDate(rawTgl);
    data.DateLine = formatDate(rawDateline);
    data.TglPO = formatDate(rawTglPo);
    data.AccTanggal = formatDate(rawAccTgl);
    data.CreatedFormatted = rawCreated ? formatDate(rawCreated) : "";

    // Normalize mixed-case DB columns (e.g., Mspk_nama, Mspk_Tanggal) to lowercase & PascalCase
    data.mspk_nomor = data.mspk_nomor || data.MSPK_Nomor || "";
    data.mspk_nama = data.mspk_nama || data.Mspk_nama || "";
    data.mspk_tanggal = data.Tanggal;
    data.mspk_dateline = data.DateLine;
    data.mspk_cus_kode = data.mspk_cus_kode || data.Mspk_cus_kode || "";
    data.mspk_jo_kode = data.mspk_jo_kode || data.MSpk_jo_kode || "";
    data.mspk_jumlah = Number(data.mspk_jumlah ?? data.Mspk_jumlah ?? 0);
    data.mspk_rencana_order = Number(data.mspk_rencana_order ?? data.Mspk_rencana_order ?? 0);
    data.mspk_ukuran = data.mspk_ukuran || data.Mspk_ukuran || "";
    data.mspk_kain = data.mspk_kain || data.Mspk_kain || "";
    data.mspk_bahan = data.mspk_bahan || data.mspk_kain || "";
    data.mspk_finishing = data.mspk_finishing || data.Mspk_finishing || "";
    data.mspk_workshop = data.mspk_workshop || data.Mspk_workshop || "";
    data.mspk_keterangan = data.mspk_keterangan || data.Mspk_keterangan || "";
    data.mspk_harga = Number(data.mspk_harga ?? data.Mspk_harga ?? 0);
    data.mspk_hargariil = Number(data.mspk_hargariil ?? 0);
    data.mspk_nominal = Number(data.mspk_nominal ?? 0);
    data.mspk_panjang = Number(data.mspk_panjang ?? 0);
    data.mspk_lebar = Number(data.mspk_lebar ?? 0);

    data.Nomor = data.mspk_nomor;
    data.Nama = data.mspk_nama;
    data.DivisiKode = Number(data.mspk_divisi || 0);
    data.Divisi = data.Divisi || "";

    // Gambar: folder & nama file sama dengan Manksi ({cab}/map/{nomor}.jpg)
    const mapDir = `${String(data.mspk_cab || data.Cab || "").trim() || "HO-"}/map`;
    const refStr = String(data.mspk_referensi || data.Referensi || "").trim();
    const mhStr = String(data.mspk_mh_nomor || data.MintaHarga || "").trim();

    data.imageUrl = buildImageUrl([
        `${mapDir}/${data.mspk_nomor}.jpg`,
        ...(refStr ? [`${mapDir}/${refStr}.jpg`] : []),
        ...(mhStr ? [`HO-/mintaharga/${mhStr}.jpg`] : []),
    ]);
    data.poImageUrl = buildImageUrl([`${mapDir}/${data.mspk_nomor}-po.jpg`]);
    data.accImageUrl = buildImageUrl([`${mapDir}/${data.mspk_nomor}-acc.jpg`]);
    data.imageCandidates = [data.imageUrl];

    return data;
};

// --- GET PRINT DATA ---
const getPrintData = async (nomor) => {
    const query = `
        SELECT 
            m.*, 
            o.jo_nama, 
            u.user_nama, 
            DATE_FORMAT(m.date_create, "%d-%b-%Y %H:%i:%s") AS created_formatted,
            tc.cus_perfect,
            tc.cus_nama,
            e.sal_nama,
            p.perush_nama,
            d.divisi AS Divisi,
            ROUND(IFNULL(m.mspk_harga, 0) * IFNULL(m.mspk_rencana_order, 0), 2) AS mspk_nominal,
            (
                SELECT GROUP_CONCAT(CONCAT(b.mkk_kode, "= ", a.nama, ": ", b.mkk_ket) SEPARATOR '\n')
                FROM tmemospk_ketkomponen b
                LEFT JOIN tketkomponen a ON a.kode = b.mkk_kode
                WHERE b.mkk_spk = m.mspk_nomor
            ) AS ketkomponen,
            (
                SELECT GROUP_CONCAT(CONCAT(z.mspks_size, "=  L: ", z.mspks_a, "   P: ", z.mspks_b) SEPARATOR '\n')
                FROM tmemospk_size z
                LEFT JOIN tukuran u ON u.ukuran = z.mspks_size
                WHERE z.mspks_nomor = m.mspk_nomor
                ORDER BY u.kode
            ) AS size_detail
        FROM tmemospk m
        LEFT JOIN tcustomer tc ON tc.cus_kode = m.mspk_cus_kode 
        LEFT JOIN tuser u ON u.user_kode = m.user_create 
        LEFT JOIN tsales e ON e.sal_kode = m.mspk_sal_kode 
        LEFT JOIN tjenisorder o ON m.mspk_jo_kode = o.jo_kode
        LEFT JOIN tperusahaan p ON m.mspk_perush_kode = p.perush_kode
        LEFT JOIN tdivisi d ON d.kode = m.mspk_divisi
        WHERE m.mspk_nomor = ?
    `;
    const [rows] = await db.query(query, [nomor]);
    if (rows.length === 0) return null;
    return rows[0];
};

// --- AUTOCOMPLETE NAMA SUGGESTIONS ---
const getNamaSuggestions = async (keyword, divisi, cusKode) => {
    const query = `
        SELECT mspk_nama AS nama, COUNT(*) AS frekuensi
        FROM tmemospk
        WHERE mspk_nama LIKE ?
          AND mspk_divisi = ?
          AND mspk_cus_kode = ?
          AND mspk_aktif = 'Y'
        GROUP BY mspk_nama
        ORDER BY frekuensi DESC, mspk_nama ASC
        LIMIT 10
    `;
    const [rows] = await db.query(query, [`%${keyword}%`, divisi, cusKode]);
    return rows.map((r) => ({ nama: r.nama, frekuensi: Number(r.frekuensi) }));
};

// --- SAVE MAP (CREATE / UPDATE) ---
const save = async (data, userKode, isNewMode, user) => {
    const conn = await db.getConnection();

    try {
        await conn.beginTransaction();

        const tglMap = new Date(data.Tanggal);
        const now = new Date();

        // 1. Validasi Tutup Buku
        const zdtClose = await getTanggalTutupBuku();
        // Mode edit diperiksa belakangan memakai data database.
        if (isNewMode && zdtClose && tglMap < zdtClose) {
            throw new Error("Anda tidak boleh input di tanggal periode yang sudah diclose.");
        }

        // 2. Validasi Tanggal Mundur
        if (isNewMode) {
            const tglMapZero = new Date(data.Tanggal);
            tglMapZero.setHours(0, 0, 0, 0);
            const nowZero = new Date();
            nowZero.setHours(0, 0, 0, 0);

            if (tglMapZero < nowZero) {
                throw new Error("Tanggal MAP tidak boleh mundur.");
            }

            // 3. Validasi Hari Libur & Jam 17:00
            const day = tglMap.getDay();
            if (day === 0 || day === 6) {
                throw new Error("Hari sabtu dan minggu HO libur. Masukkan inputan ke hari senin saja.");
            }

            if (now.getHours() >= 17 && tglMapZero <= nowZero) {
                throw new Error("Sudah lewat jam 5 sore. Masukkan inputan ke hari berikutnya.");
            }
        }

        // 4. Validasi Deadline
        const deadlineDate = new Date(data.DateLine);
        const memoDate = new Date(data.Tanggal);
        deadlineDate.setHours(0, 0, 0, 0);
        memoDate.setHours(0, 0, 0, 0);
        if (deadlineDate < memoDate) {
            throw new Error("Tanggal deadline harus >= tanggal memo.");
        }

        // 5. Sanitasi Data
        const hargaJual = safeNum(data.HargaJual || data.mspk_harga);
        const hargaRiil = safeNum(data.HargaRiil || data.mspk_hargariil);
        const rencanaOrder = safeNum(data.RencanaOrder || data.mspk_rencana_order);
        const jumlah = safeNum(data.Jumlah || data.mspk_jumlah);
        const isSpanduk = String(data.Divisi).charAt(0) === "1";

        const panjang = safeNum(data.Panjang || data.mspk_panjang);
        const lebar = safeNum(data.Lebar || data.mspk_lebar);
        const ketUkuran = data.KetUkuran || data.mspk_ukuran || "";
        const gramasi = isSpanduk ? "" : data.Gramasi || data.mspk_gramasi || "";
        const sablon = isSpanduk ? "N" : data.Sablon || data.mspk_sablon || "N";
        const bordir = isSpanduk ? "N" : data.Bordir || data.mspk_bordir || "N";
        const sublim = isSpanduk ? "N" : data.Sublim || data.mspk_sublim || "N";

        // Divisi 5: Panjang & Lebar wajib > 0
        if (String(data.Divisi).charAt(0) === "5") {
            if (panjang <= 0) throw new Error("Ukuran panjang harus diisi.");
            if (lebar <= 0) throw new Error("Ukuran lebar harus diisi.");
        }

        // Revisi
        if (data.IsRevisi === "Y") {
            if (!data.RevisiNo) throw new Error("Revisi ke harus diisi.");
            if (!data.Referensi) throw new Error("Nomor Referensi harus diisi.");
        }

        // Qty Rencana vs Detail Size
        const totalSizeQty = data.Sizes && Array.isArray(data.Sizes)
            ? data.Sizes.reduce((sum, item) => sum + safeNum(item.qty), 0)
            : 0;
        if (totalSizeQty !== 0 && totalSizeQty !== rencanaOrder) {
            throw new Error("Rencana Order vs Total Detail Qty Rencana Order harus sama.");
        }

        // Keterangan Komponen
        if (data.Komponen && Array.isArray(data.Komponen)) {
            for (const k of data.Komponen) {
                if (k.pakai && !k.ket) {
                    throw new Error(`Jika komponen [${k.nama}] dicentang, keterangan harus diisi.`);
                }
            }
        }

        if (!data.PerushKode) {
            throw new Error("Perusahaan harus diisi.");
        }

        const divisiChar = String(data.Divisi).charAt(0);
        if (["3", "4"].includes(divisiChar) && (!data.TipeSpk || !String(data.TipeSpk).trim())) {
            throw new Error("Tipe Memo (Premium/Medium) wajib diisi untuk divisi ini.");
        }

        const isDivisi3 = divisiChar === "3";

        if (divisiChar === "4" && !String(data.RencanaSize || "").trim()) {
            throw new Error("Rencana Size wajib dipilih untuk divisi ini.");
        }

        // Customer ACC
        if (isNewMode) {
            if (!isDivisi3) {
                if (data.AccCustomer !== "Y") {
                    throw new Error("Customer belum menyetujui pesanan ini. MAP tidak bisa disimpan.");
                }
                if (!data.AccTanggal) {
                    throw new Error("Tanggal persetujuan customer wajib diisi.");
                }
            }
        } else {
            const [existingRows] = await conn.query(
                `SELECT mspk_acc_customer FROM tmemospk WHERE mspk_nomor = ?`,
                [data.Nomor],
            );
            const wasApproved = existingRows[0]?.mspk_acc_customer === "Y";
            if (!isDivisi3 && !wasApproved) {
                if (data.AccCustomer === "Y" && !data.AccTanggal) {
                    throw new Error("Tanggal persetujuan customer wajib diisi.");
                }
            }
        }

        let nomorMap = data.Nomor;
        let mspkAktif;

        if (isNewMode) {
            if (!nomorMap || nomorMap === "Baru= Nomor Otomatis") {
                nomorMap = await generateNomor(conn, data.PerushKode, data.JoKode);
            }

            if (data.Referensi && String(data.Referensi).trim()) {
                copyLampiranFromReferensi(data.Cab || "HO-", data.Referensi, nomorMap);
            }

            const noPoPending = await syncNoPoApproval(conn, nomorMap, data, userKode);
            mspkAktif = noPoPending ? "N" : "Y";

            const insertQ = `
                INSERT INTO tmemospk (
                    mspk_nomor, mspk_nama, mspk_nama2, mspk_divisi, mspk_cus_kode,
                    mspk_sal_kode, mspk_statuskerja, mspk_ukuran, mspk_gramasi,
                    mspk_panjang, mspk_lebar, mspk_kain, mspk_finishing, mspk_sablon,
                    mspk_bordir, mspk_sublim, mspk_jumlah, mspk_harga, mspk_hargariil,
                    mspk_keterangan, mspk_cab, mspk_cab2, mspk_workshop, mspk_workshop2,
                    mspk_jo_kode, mspk_tanggal, mspk_dateline, mspk_pen_nomor, mspk_pen_id,
                    mspk_mh_nomor, mspk_nomor_po, mspk_tgl_po, mspk_perush_kode,
                    mspk_rencana_order, date_create, user_create, mspk_revisi,
                    mspk_tipe_revisi, mspk_revisi_no, mspk_referensi, mspk_revisi_note,
                    mspk_tipe, mspk_cmo, mspk_tgl_cmo, mspk_newdesign, mspk_rencana_size,
                    mspk_acc_customer, mspk_acc_tanggal, mspk_aktif
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `;

            const insertParams = [
                nomorMap,
                data.Nama,
                data.Nama2 || data.Nama,
                data.Divisi,
                data.CustKode || data.mspk_cus_kode,
                data.SalesKode || data.mspk_sal_kode,
                data.StatusKerja || "Order",
                ketUkuran,
                gramasi,
                panjang,
                lebar,
                data.Kain || "",
                data.Finishing || "",
                sablon,
                bordir,
                sublim,
                jumlah,
                hargaJual,
                hargaRiil,
                data.Keterangan || "",
                data.Cab || "HO-",
                data.Cab2 || "",
                data.Workshop || "HO-",
                data.Workshop2 || "",
                data.JoKode,
                data.Tanggal,
                data.DateLine,
                data.Penawaran || "",
                data.PenawaranId || "",
                data.MintaHarga || "",
                data.NomorPO || null,
                data.TglPO || null,
                data.PerushKode,
                rencanaOrder,
                userKode,
                "N",
                data.TipeRevisi || 1,
                data.RevisiNo || 0,
                data.Referensi || "",
                data.RevisiNote || "",
                data.TipeSpk || "",
                data.Cmo || "",
                data.Cmo && String(data.Cmo).trim() ? new Date() : null,
                data.DesignBaru || "N",
                isSpanduk ? "" : data.RencanaSize || "",
                data.AccCustomer || "N",
                data.AccTanggal || null,
                mspkAktif,
            ];

            await conn.query(insertQ, insertParams);

            if (data.IsRevisi === "Y" && data.Referensi) {
                await conn.query(
                    `UPDATE tmemospk SET mspk_revisi = "Y", mspk_aktif = "N" WHERE mspk_nomor = ?`,
                    [data.Referensi],
                );
            }
        } else {
            // EDIT MODE
            const [[existingCmo]] = await conn.query(
                `SELECT mspk_cmo, mspk_tgl_cmo FROM tmemospk WHERE mspk_nomor = ?`,
                [nomorMap],
            );
            const cmoBaru = !existingCmo?.mspk_cmo && data.Cmo && String(data.Cmo).trim();
            const cmoBatal = existingCmo?.mspk_cmo && (!data.Cmo || !String(data.Cmo).trim());
            let tglCmoValue = existingCmo?.mspk_tgl_cmo || null;
            if (cmoBaru) tglCmoValue = new Date();
            if (cmoBatal) tglCmoValue = null;

            const noPoPendingEdit = await syncNoPoApproval(conn, nomorMap, data, userKode);
            mspkAktif = noPoPendingEdit ? "N" : "Y";

            const updateQ = `
                UPDATE tmemospk SET
                    mspk_nama = ?, mspk_nama2 = ?, mspk_divisi = ?, mspk_cus_kode = ?, mspk_sal_kode = ?,
                    mspk_jo_kode = ?, mspk_statuskerja = ?, mspk_ukuran = ?, mspk_gramasi = ?,
                    mspk_panjang = ?, mspk_lebar = ?, mspk_kain = ?, mspk_finishing = ?,
                    mspk_sablon = ?, mspk_bordir = ?, mspk_sublim = ?, mspk_jumlah = ?,
                    mspk_harga = ?, mspk_hargariil = ?, mspk_keterangan = ?, mspk_cab = ?,
                    mspk_cab2 = ?, mspk_workshop = ?, mspk_workshop2 = ?, mspk_tanggal = ?,
                    mspk_dateline = ?, mspk_pen_nomor = ?, mspk_pen_id = ?, mspk_mh_nomor = ?,
                    mspk_nomor_po = ?, mspk_tgl_po = ?, mspk_rencana_order = ?,
                    date_modified = NOW(), user_modified = ?,
                    mspk_tipe_revisi = ?, mspk_tipe = ?, mspk_cmo = ?, mspk_tgl_cmo = ?,
                    mspk_newdesign = ?, mspk_rencana_size = ?, mspk_acc_customer = ?,
                    mspk_acc_tanggal = ?, mspk_aktif = ?
                WHERE mspk_nomor = ?
            `;

            const updateParams = [
                data.Nama,
                data.Nama2 || data.Nama,
                data.Divisi,
                data.CustKode || data.mspk_cus_kode,
                data.SalesKode || data.mspk_sal_kode,
                data.JoKode,
                data.StatusKerja || "Order",
                ketUkuran,
                gramasi,
                panjang,
                lebar,
                data.Kain || "",
                data.Finishing || "",
                sablon,
                bordir,
                sublim,
                jumlah,
                hargaJual,
                hargaRiil,
                data.Keterangan || "",
                data.Cab || "HO-",
                data.Cab2 || "",
                data.Workshop || "HO-",
                data.Workshop2 || "",
                data.Tanggal,
                data.DateLine,
                data.Penawaran || "",
                data.PenawaranId || "",
                data.MintaHarga || "",
                data.NomorPO || null,
                data.TglPO || null,
                rencanaOrder,
                userKode,
                data.TipeRevisi || 1,
                data.TipeSpk || "",
                data.Cmo || "",
                tglCmoValue,
                data.DesignBaru || "N",
                isSpanduk ? "" : data.RencanaSize || "",
                data.AccCustomer || "N",
                data.AccTanggal || null,
                mspkAktif,
                nomorMap,
            ];

            const [[lama]] = await conn.query(
                `SELECT mspk_tanggal, mspk_sal_kode, user_create, mspk_close
                 FROM tmemospk WHERE mspk_nomor = ? FOR UPDATE`,
                [nomorMap],
            );
            if (!lama) throw new Error("Data MAP tidak ditemukan.");
            const [pinRows] = await conn.query(
                `SELECT pin_acc, pin_dipakai FROM tspk_pin5 WHERE pin_trs = "MAP" AND pin_jenis != "NOPO" AND pin_nomor = ? ORDER BY pin_urut DESC LIMIT 1`,
                [nomorMap],
            );
            const pin = pinRows[0];
            let statusPin = "";
            if (pin?.pin_acc === "N") statusPin = "TOLAK";
            else if (pin && pin.pin_dipakai === "") {
                statusPin = pin.pin_acc === "Y" ? "ACC" : "WAIT";
            }
            assertDocumentEditable({
                label: "MAP",
                salesKode: lama.mspk_sal_kode,
                userCreate: lama.user_create,
                isClosed: lama.mspk_close === "Y",
                statusPin,
                isTutupBuku: !!(
                    zdtClose &&
                    new Date(lama.mspk_tanggal) < zdtClose &&
                    statusPin !== "ACC"
                ),
                user,
            });

            await conn.query(updateQ, updateParams);

            if (statusPin === "ACC") {
                await conn.query(
                    `UPDATE tspk_pin5 SET pin_dipakai = "Y" WHERE pin_trs = "MAP" AND pin_jenis != "NOPO" AND pin_nomor = ? AND pin_dipakai = ""`,
                    [nomorMap],
                );
            }
        }

        // REPLACE SIZES
        await conn.query(`DELETE FROM tmemospk_size WHERE mspks_nomor = ?`, [nomorMap]);
        if (data.Sizes && Array.isArray(data.Sizes)) {
            for (const s of data.Sizes) {
                if (Number(s.qty || 0) > 0) {
                    await conn.query(
                        `INSERT INTO tmemospk_size (mspks_nomor, mspks_size, mspks_qty, mspks_a, mspks_b) VALUES (?, ?, ?, ?, ?)`,
                        [nomorMap, s.size, s.qty, s.lb || 0, s.pb || 0],
                    );
                }
            }
        }

        // REPLACE KOMPONEN
        await conn.query(`DELETE FROM tmemospk_ketkomponen WHERE mkk_spk = ?`, [nomorMap]);
        if (data.Komponen && Array.isArray(data.Komponen)) {
            for (const k of data.Komponen) {
                if (k.pakai) {
                    await conn.query(
                        `INSERT INTO tmemospk_ketkomponen (mkk_spk, mkk_kode, mkk_ket) VALUES (?, ?, ?)`,
                        [nomorMap, k.kode, k.ket || ""],
                    );
                }
            }
        }

        // LINK PENAWARAN (jika ada)
        if (data.Penawaran && data.PenawaranId) {
            let sqlPen = `UPDATE tpenawaran_dtl SET pend_status = "CLOSE"`;
            const paramsPen = [];
            if (data.MintaHarga) {
                sqlPen += `, pend_minta = ?`;
                paramsPen.push(data.MintaHarga);
            }
            sqlPen += ` WHERE pend_pen_nomor = ? AND pend_id = ?`;
            paramsPen.push(data.Penawaran, data.PenawaranId);
            await conn.query(sqlPen, paramsPen);
        }

        await conn.commit();
        return nomorMap;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
};

// --- DELETE MAP ---
const deleteMap = async (nomor, user) => {
    const [rows] = await db.query(
        `SELECT mspk_jumlah_kirim, mspk_tanggal FROM tmemospk WHERE mspk_nomor = ?`,
        [nomor],
    );
    if (rows.length === 0) throw new Error("Data MAP tidak ditemukan.");

    if (Number(rows[0].mspk_jumlah_kirim || 0) !== 0) {
        throw new Error("MAP tersebut sudah memiliki pengiriman. Tidak bisa dihapus.");
    }

    const zdtClose = await getTanggalTutupBuku();
    const tglInput = new Date(rows[0].mspk_tanggal);
    if (zdtClose && tglInput < zdtClose) {
        throw new Error("Transaksi sudah masuk periode Tutup Buku. Tidak bisa dihapus.");
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query(`DELETE FROM tbarang WHERE brg_kode = ?`, [nomor]);
        await conn.query(`DELETE FROM tmemospk_size WHERE mspks_nomor = ?`, [nomor]);
        await conn.query(`DELETE FROM tmemospk_ketkomponen WHERE mkk_spk = ?`, [nomor]);
        await conn.query(`DELETE FROM tmemospk WHERE mspk_nomor = ?`, [nomor]);
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
};

// --- TOGGLE CLOSE / OPEN ---
const toggleClose = async (nomor, isClose, user = null, alasan = "") => {
    const [mapRows] = await db.query(
        `SELECT mspk_nomor, mspk_tanggal, mspk_sal_kode, user_create, mspk_jumlah_kirim, mspk_close
         FROM tmemospk WHERE mspk_nomor = ?`,
        [nomor],
    );
    if (mapRows.length === 0) throw new Error("Data MAP tidak ditemukan.");
    const map = mapRows[0];

    if (user && !user.isManager) {
        const userSal = String(user.sales_kode || "").trim().toUpperCase();
        const userKode = String(user.kode || user.nama || "").trim().toUpperCase();
        const mapSal = String(map.mspk_sal_kode || "").trim().toUpperCase();
        const mapCreator = String(map.user_create || "").trim().toUpperCase();

        const isOwner = (userSal && userSal === mapSal) || (userKode && userKode === mapCreator);
        if (!isOwner) {
            throw new Error("Anda tidak berhak mengubah status close pada MAP milik sales lain.");
        }
    }

    const zdtClose = await getTanggalTutupBuku();
    const tglMap = new Date(map.mspk_tanggal);
    if (zdtClose && tglMap < zdtClose) {
        throw new Error("Transaksi sudah masuk periode Tutup Buku. Status close tidak bisa diubah.");
    }

    const [soRows] = await db.query(
        `SELECT nomor FROM (
            SELECT so_nomor AS nomor FROM tsalesorder WHERE so_memo = ? AND so_aktif = 'Y'
            UNION ALL
            SELECT spk_nomor AS nomor FROM tspk WHERE spk_memo = ?
        ) x LIMIT 1`,
        [nomor, nomor],
    );

    if (isClose === "N") {
        if (soRows.length > 0) {
            throw new Error(`MAP ini sudah jadi SO/SPK Nomor: ${soRows[0].nomor}. Tidak bisa Open.`);
        }
    } else {
        if (soRows.length > 0) {
            throw new Error(`MAP ini sudah terhubung dengan SO/SPK Nomor: ${soRows[0].nomor}. Status close dikunci.`);
        }
        if (Number(map.mspk_jumlah_kirim || 0) > 0) {
            throw new Error("MAP ini sudah memiliki pengiriman barang. Tidak bisa di-Close manual.");
        }
        const [sjRows] = await db.query(
            `SELECT sjd_sj_nomor FROM tsj_dtl_memo WHERE sjd_mspk_nomor = ? LIMIT 1`,
            [nomor],
        );
        if (sjRows.length > 0) {
            throw new Error(`MAP ini sudah memiliki Surat Jalan (${sjRows[0].sjd_sj_nomor}). Tidak bisa di-Close.`);
        }
        if (!alasan || !String(alasan).trim()) {
            throw new Error("Alasan Close wajib diisi.");
        }
    }

    const userMod = String(user ? (user.nama || user.sales_kode || "MOBILE") : "SYSTEM").toUpperCase().slice(0, 10);
    await db.query(
        `UPDATE tmemospk SET mspk_close = ?, user_modified = ?, date_modified = NOW() WHERE mspk_nomor = ?`,
        [isClose, userMod, nomor],
    );
};

// --- APPROVE CMO ---
const approveCmo = async (nomor, userKode) => {
    await db.query(
        `UPDATE tmemospk SET mspk_cmo = ?, mspk_tgl_cmo = NOW() WHERE mspk_nomor = ?`,
        [userKode, nomor],
    );
};

// --- BATAL APPROVE CMO ---
const batalApproveCmo = async (nomor) => {
    await db.query(
        `UPDATE tmemospk SET mspk_cmo = '', mspk_tgl_cmo = NULL WHERE mspk_nomor = ?`,
        [nomor],
    );
};

// --- REQUEST PIN 5 ---
const requestPin5 = async (nomor, alasan, userKode) => {
    const [mapRows] = await db.query(
        `SELECT mspk_nama, mspk_tanggal FROM tmemospk WHERE mspk_nomor = ?`,
        [nomor],
    );
    if (mapRows.length === 0) throw new Error("Data MAP tidak ditemukan.");

    const [pinRows] = await db.query(
        `SELECT pin_urut, pin_dipakai FROM tspk_pin5 WHERE pin_trs = "MAP" AND pin_jenis != "NOPO" AND pin_nomor = ? ORDER BY pin_urut DESC LIMIT 1`,
        [nomor],
    );

    let urut = 1;
    if (pinRows.length > 0) {
        urut = pinRows[0].pin_dipakai === "" ? pinRows[0].pin_urut : pinRows[0].pin_urut + 1;
    }

    const query = `
        INSERT INTO tspk_pin5 (
            pin_trs, pin_nomor, pin_urut, pin_tgl_trs, pin_ket, pin_tgl_minta, pin_user_minta, pin_alasan
        ) VALUES ("MAP", ?, ?, ?, ?, NOW(), ?, ?)
        ON DUPLICATE KEY UPDATE
            pin_tgl_trs = VALUES(pin_tgl_trs),
            pin_ket = VALUES(pin_ket),
            pin_alasan = VALUES(pin_alasan),
            pin_acc = "",
            pin_tgl_minta = NOW(),
            pin_user_minta = VALUES(pin_user_minta)
    `;

    await db.query(query, [
        nomor,
        urut,
        mapRows[0].mspk_tanggal,
        mapRows[0].mspk_nama,
        userKode,
        alasan,
    ]);
};

// --- CLEAR PENAWARAN ---
const clearPenawaran = async (nomor, userKode) => {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [[row]] = await conn.query(
            `SELECT mspk_pen_nomor, mspk_pen_id FROM tmemospk WHERE mspk_nomor = ? FOR UPDATE`,
            [nomor],
        );
        if (!row) throw new Error("Data MAP tidak ditemukan.");
        if (!row.mspk_pen_nomor) throw new Error("MAP ini tidak terkait dengan Penawaran.");

        await conn.query(
            `UPDATE tmemospk SET mspk_pen_nomor = "", mspk_pen_id = "", user_modified = ?, date_modified = NOW() WHERE mspk_nomor = ?`,
            [userKode, nomor],
        );

        await conn.query(
            `UPDATE tpenawaran_dtl SET pend_status = 'OPEN', pend_minta = '' WHERE pend_pen_nomor = ? AND pend_id = ?`,
            [row.mspk_pen_nomor, row.mspk_pen_id],
        );

        await conn.commit();
        return true;
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
};

// --- KATALOG CUSTOMER ---
const getKatalogCustomer = async (cusKode, q = "", page = 1, limit = 20) => {
    const offset = (Number(page) - 1) * Number(limit);
    let where = `WHERE mspk_cus_kode = ? AND mspk_aktif = 'Y' AND mspk_revisi = 'N'`;
    const params = [cusKode];

    if (q) {
        where += ` AND (mspk_nomor LIKE ? OR mspk_nama LIKE ?)`;
        params.push(`%${q}%`, `%${q}%`);
    }

    const [countRows] = await db.query(
        `SELECT COUNT(*) AS total FROM tmemospk ${where}`,
        params,
    );
    const total = countRows[0]?.total || 0;

    const dataParams = [...params, Number(limit), Number(offset)];
    const [rows] = await db.query(
        `SELECT mspk_nomor AS nomor, mspk_nama AS nama, mspk_tanggal AS tanggal,
                mspk_jumlah AS jumlah, mspk_harga AS harga
         FROM tmemospk ${where}
         ORDER BY mspk_tanggal DESC
         LIMIT ? OFFSET ?`,
        dataParams,
    );

    return { total, rows };
};

// --- SEARCH LHK DESAIN ---
const searchLhkDesain = async (keyword = "") => {
    const like = `%${keyword}%`;
    const [rows] = await db.query(
        `SELECT l.lhk_nomor AS Nomor, l.lhk_pd_nomor AS PdNomor,
                h.pd_nama_project AS NamaProject, c.cus_nama AS Customer
         FROM tlhk_desain l
         LEFT JOIN tpermintaan_desain h ON h.pd_nomor = l.lhk_pd_nomor
         LEFT JOIN tcustomer c ON c.cus_kode = h.pd_customer
         WHERE l.lhk_nomor LIKE ? OR h.pd_nama_project LIKE ?
         ORDER BY l.lhk_date_create DESC
         LIMIT 20`,
        [like, like],
    );
    return rows;
};

module.exports = {
    getTanggalTutupBuku,
    generateNomor,
    getInitGrids,
    getSpkInformasi,
    loadMintaHarga,
    getNoPoStatus,
    syncNoPoApproval,
    getUploadCabang,
    processImage,
    getBrowseList,
    getById,
    save,
    deleteMap,
    toggleClose,
    approveCmo,
    batalApproveCmo,
    requestPin5,
    clearPenawaran,
    getKatalogCustomer,
    searchLhkDesain,
    checkDuplikatNama,
    getDivisi,
    getJenisOrder,
    getPabrik,
    getPrintData,
    getNamaSuggestions,
};
