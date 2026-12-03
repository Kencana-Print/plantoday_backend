const db = require("../config/dbPenawaran");

const EXCLUDED_DIVISI = [3, 6];

const isExcludedDivisi = (val) => {
    const first = String(val || "").trim().charAt(0);
    return first === "3" || first === "6";
};

const buildUserScopeClause = (userCtx, salesCol, userCreateCol = null) => {
    if (userCtx?.isManager) return { sql: "", params: [] };
    const salesKode = String(userCtx?.salesKode || "").trim();
    const userNama = String(userCtx?.userNama || "").trim();

    if (!salesKode && !userNama) {
        return { sql: " AND 1 = 0", params: [] };
    }
    if (userCreateCol && salesKode && userNama) {
        return {
            sql: ` AND (${salesCol} = ? OR UPPER(COALESCE(${userCreateCol}, '')) = UPPER(?))`,
            params: [salesKode, userNama],
        };
    }
    if (salesKode) {
        return { sql: ` AND ${salesCol} = ?`, params: [salesKode] };
    }
    return {
        sql: ` AND UPPER(COALESCE(${userCreateCol}, '')) = UPPER(?)`,
        params: [userNama],
    };
};

const parsePagination = (page = 1, limit = 50) => {
    const limitNum = Math.max(1, Number(limit) || 50);
    const pageNum = Math.max(1, Number(page) || 1);
    const offset = (pageNum - 1) * limitNum;
    return { limitNum, pageNum, offset };
};

// --- MASTER LOOKUPS ---
const getPerusahaan = async () => {
    const [rows] = await db.query(
        `SELECT
            p.perush_kode, p.perush_nama, p.perush_alamat,
            p.perush_kota, p.perush_telp, p.perush_fax,
            d.nama AS ttd_nama, d.jabatan AS ttd_jabatan
         FROM tperusahaan p
         LEFT JOIN tdigitalsign d ON d.kode = p.perush_kode
         ORDER BY p.perush_nama`,
    );
    return rows;
};

const searchCustomer = async (keyword = "", page = 1, limit = 50) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    let whereClause = `WHERE cus_aktif = 0 AND cus_iscabang = 0`;

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (cus_kode LIKE ? OR cus_nama LIKE ?)`;
        params.push(like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total FROM tcustomer ${whereClause}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT cus_kode AS Kode, cus_nama AS Nama, cus_alamat AS Alamat,
                cus_kota AS Kota, cus_cp AS CP, cus_perfect AS cus_perfect
         FROM tcustomer
         ${whereClause}
         ORDER BY cus_nama ASC, cus_kode ASC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const getSales = async (userCtx = { isManager: true }) => {
    const params = [];
    let whereClause = `WHERE sal_aktif = "Y"`;

    if (!userCtx?.isManager) {
        const salesKode = String(userCtx?.salesKode || "").trim();
        const userNama = String(userCtx?.userNama || "").trim();
        if (salesKode) {
            whereClause += ` AND sal_kode = ?`;
            params.push(salesKode);
        } else if (userNama) {
            whereClause += ` AND UPPER(sal_nama) = UPPER(?)`;
            params.push(userNama);
        } else {
            whereClause += ` AND 1 = 0`;
        }
    }

    const [rows] = await db.query(
        `SELECT sal_kode, sal_nama, sal_alamat FROM tsales ${whereClause} ORDER BY sal_kode`,
        params,
    );
    return rows;
};

const getDivisi = async () => {
    const [rows] = await db.query(
        `SELECT kode, divisi AS nama FROM tdivisi WHERE kode NOT IN (0, 3, 6) ORDER BY kode`,
    );
    return rows;
};

const searchJenisOrder = async (divisi = "") => {
    if (divisi && isExcludedDivisi(divisi)) {
        return { items: [] };
    }

    let whereClause = "WHERE jo_divisi NOT IN (3, 6)";
    const params = [];

    if (divisi) {
        const divStr = String(divisi).trim().charAt(0);
        if (divStr === "4") {
            whereClause = "WHERE jo_divisi = 4";
        } else {
            whereClause += " AND jo_divisi = ?";
            params.push(divStr);
        }
    }

    const [rows] = await db.query(
        `SELECT jo_kode, jo_nama FROM tjenisorder ${whereClause} ORDER BY jo_kode ASC`,
        params,
    );
    return { items: rows };
};

const getCabangPabrik = async (type = "") => {
    let query = `SELECT pab_kode AS Kode, pab_nama AS Nama, pab_alamat AS Alamat FROM tpabrik`;
    if (type === "po-internal") {
        query += ` WHERE pab_kode IN ('P01', 'P02', 'P03', 'P04', 'P05', 'HO-')`;
    }
    query += ` ORDER BY pab_kode`;
    const [rows] = await db.query(query);
    return rows;
};

const getWorkshops = async () => {
    const [rows] = await db.query(
        `SELECT DISTINCT pab_kode AS Workshop FROM tpabrik ORDER BY pab_kode`,
    );
    return rows.map((r) => r.Workshop);
};

const getKepentinganSpk = async () => {
    const [rows] = await db.query(
        `SELECT kepentingan FROM tspk_kepentingan ORDER BY kode`,
    );
    return rows.map((r) => r.kepentingan);
};

const getKetPo = async () => {
    const [rows] = await db.query(`SELECT ket, acc FROM tspk_ketpo`);
    return [{ ket: "", acc: "N" }, ...rows];
};

// --- TRANSACTION MODAL LOOKUPS ---
const searchMintaHarga = async (
    keyword = "",
    custKode = "",
    page = 1,
    limit = 50,
    userCtx = { isManager: true },
) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    let whereClause = `WHERE UPPER(COALESCE(m.mh_status, '')) = 'DONE' AND COALESCE(m.mh_divisi, 0) NOT IN (3, 6)`;

    const scope = buildUserScopeClause(userCtx, "m.mh_sal_kode", "m.user_create");
    whereClause += scope.sql;
    params.push(...scope.params);

    if (custKode && String(custKode).trim() !== "") {
        whereClause += ` AND m.mh_cus_kode = ?`;
        params.push(String(custKode).trim());
    }

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (m.mh_nomor LIKE ? OR m.mh_nama LIKE ?)`;
        params.push(like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total FROM tmintaharga m ${whereClause}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT
            m.mh_nomor AS Nomor,
            DATE_FORMAT(m.mh_tanggal, "%d-%m-%Y") AS Tanggal,
            v.divisi AS Divisi,
            m.mh_divisi AS DivisiKode,
            s.sal_nama AS Sales,
            m.mh_nama AS Nama,
            m.mh_jmlorder AS QtyOrder,
            m.mh_harga_kalkulasi AS Harga
         FROM tmintaharga m
         LEFT JOIN tsales s ON s.sal_kode = m.mh_sal_kode
         LEFT JOIN tdivisi v ON v.kode = m.mh_divisi
         ${whereClause}
         ORDER BY m.mh_nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const searchPenawaran = async (
    keyword = "",
    custKode = "",
    page = 1,
    limit = 50,
    userCtx = { isManager: true },
) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    let whereClause = `WHERE COALESCE(h.pen_divisi, 1) NOT IN (3, 6)`;

    const scope = buildUserScopeClause(userCtx, "h.pen_sal_kode", "h.user_create");
    whereClause += scope.sql;
    params.push(...scope.params);

    if (custKode && String(custKode).trim() !== "") {
        whereClause += ` AND h.pen_cus_kode = ?`;
        params.push(String(custKode).trim());
    }

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (h.pen_nomor LIKE ? OR c.cus_nama LIKE ?)`;
        params.push(like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total
         FROM tpenawaran_hdr h
         LEFT JOIN tcustomer c ON h.pen_cus_kode = c.cus_kode
         ${whereClause}`,
        params,
    );

    // Agregat status per item dipakai picker agar bisa membedakan CLOSE (dipakai
    // MAP / selesai) dengan BATAL (dibatalkan) — lihat penawaran_picker_status.dart.
    const [rows] = await db.query(
        `SELECT
            h.pen_nomor,
            DATE_FORMAT(h.pen_tanggal, "%d-%m-%Y") AS pen_tanggal,
            h.pen_cus_kode,
            c.cus_nama,
            COALESCE(h.pen_sal_kode, '') AS pen_sal_kode,
            COALESCE(s.sal_nama, '') AS sal_nama,
            COALESCE(h.pen_divisi, '') AS pen_divisi,
            COALESCE(h.pen_digitalsign, '') AS pen_digitalsign,
            CASE WHEN COALESCE(h.pen_digitalsign, '') = 'Y' THEN 1 ELSE 0 END AS is_approved,
            COALESCE(agg.open_count, 0) AS open_count,
            COALESCE(agg.close_count, 0) AS close_count,
            COALESCE(agg.batal_count, 0) AS batal_count,
            COALESCE(agg.total_count, 0) AS total_count,
            CASE WHEN COALESCE(agg.open_count, 0) > 0 THEN 1 ELSE 0 END AS has_open_item,
            CASE WHEN EXISTS (
                SELECT 1
                FROM tmemospk m
                INNER JOIN tpenawaran_dtl dm
                    ON dm.pend_pen_nomor = m.mspk_pen_nomor
                   AND dm.pend_id = m.mspk_pen_id
                WHERE m.mspk_pen_nomor = h.pen_nomor
                  AND (m.mspk_aktif = 'Y' OR m.mspk_aktif IS NULL)
            ) THEN 1 ELSE 0 END AS used_by_map,
            COALESCE((
                SELECT m.mspk_nomor
                FROM tmemospk m
                WHERE m.mspk_pen_nomor = h.pen_nomor
                  AND (m.mspk_aktif = 'Y' OR m.mspk_aktif IS NULL)
                ORDER BY m.mspk_tanggal DESC
                LIMIT 1
            ), '') AS map_nomor
         FROM tpenawaran_hdr h
         LEFT JOIN tcustomer c ON h.pen_cus_kode = c.cus_kode
         LEFT JOIN tsales s ON h.pen_sal_kode = s.sal_kode
         LEFT JOIN (
            SELECT
                pend_pen_nomor,
                SUM(CASE WHEN UPPER(COALESCE(pend_status, '')) NOT IN ('CLOSE', 'BATAL') THEN 1 ELSE 0 END) AS open_count,
                SUM(CASE WHEN UPPER(COALESCE(pend_status, '')) = 'CLOSE' THEN 1 ELSE 0 END) AS close_count,
                SUM(CASE WHEN UPPER(COALESCE(pend_status, '')) = 'BATAL' THEN 1 ELSE 0 END) AS batal_count,
                COUNT(*) AS total_count
            FROM tpenawaran_dtl
            GROUP BY pend_pen_nomor
         ) agg ON agg.pend_pen_nomor = h.pen_nomor
         ${whereClause}
         ORDER BY h.pen_tanggal DESC, h.pen_nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const searchPenawaranDetail = async (
    penawaranNomor,
    userCtx = { isManager: true },
) => {
    if (!penawaranNomor) return { items: [] };

    const params = [String(penawaranNomor).trim()];
    let whereClause = `WHERE d.pend_pen_nomor = ? AND COALESCE(h.pen_divisi, 1) NOT IN (3, 6)`;

    const scope = buildUserScopeClause(userCtx, "h.pen_sal_kode", "h.user_create");
    whereClause += scope.sql;
    params.push(...scope.params);

    const [rows] = await db.query(
        `SELECT
            d.pend_id AS id,
            d.pend_nama_barang AS Nama,
            d.pend_bahan AS Bahan,
            d.pend_ukuran AS Ukuran,
            d.pend_satuan AS Satuan,
            d.pend_qty AS Qty,
            d.pend_harga AS Harga,
            (d.pend_qty * d.pend_harga) AS Total,
            d.pend_minta AS Minta,
            UPPER(COALESCE(d.pend_status, '')) AS Status,
            COALESCE(d.pend_batal, '') AS KetBatal,
            COALESCE(h.pen_digitalsign, '') AS pen_digitalsign
         FROM tpenawaran_dtl d
         INNER JOIN tpenawaran_hdr h ON h.pen_nomor = d.pend_pen_nomor
         ${whereClause}
         ORDER BY d.pend_id`,
        params,
    );
    return { items: rows };
};

const searchSpkProduksi = async (
    keyword = "",
    page = 1,
    limit = 50,
    userCtx = { isManager: true },
) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];

    let whereClause = `WHERE Aktif = 'Y' AND Divisi NOT IN (3, 6)`;
    const scope = buildUserScopeClause(userCtx, "SalKode", "UserCreate");
    whereClause += scope.sql;
    params.push(...scope.params);

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (Nomor LIKE ? OR Nama LIKE ?)`;
        params.push(like, like);
    }

    const baseQuery = `
        FROM (
            SELECT
                spk_nomor AS Nomor, spk_nama AS Nama,
                DATE_FORMAT(spk_tanggal, '%d-%m-%Y') AS Tanggal,
                spk_tanggal AS SortTgl,
                spk_jumlah AS Jumlah, spk_ukuran AS Ukuran, spk_kain AS Kain,
                spk_finishing AS Finishing, spk_aktif AS Aktif,
                spk_divisi AS Divisi, spk_sal_kode AS SalKode, user_create AS UserCreate
            FROM tspk
            UNION ALL
            SELECT
                mspk_nomor AS Nomor, mspk_nama AS Nama,
                DATE_FORMAT(mspk_tanggal, '%d-%m-%Y') AS Tanggal,
                mspk_tanggal AS SortTgl,
                mspk_jumlah AS Jumlah, mspk_ukuran AS Ukuran, mspk_kain AS Kain,
                mspk_finishing AS Finishing, mspk_aktif AS Aktif,
                mspk_divisi AS Divisi, mspk_sal_kode AS SalKode, user_create AS UserCreate
            FROM tmemospk
        ) a
        ${whereClause}
    `;

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total ${baseQuery}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT Nomor, Nama, Tanggal, Jumlah, Ukuran, Kain, Finishing, Aktif
         ${baseQuery}
         ORDER BY SortTgl DESC, Nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const searchMapGarmen = async (
    keyword = "",
    cusKode = "",
    perushKode = "",
    divisi = "",
    includeClosed = false,
    userCtx = { isManager: true },
) => {
    const params = [];
    const requestedDivisi = divisi
        ? String(divisi)
              .split(",")
              .map((d) => d.trim())
              .filter(Boolean)
        : [];
    const allowedDivisi = requestedDivisi.filter((d) => !isExcludedDivisi(d));

    if (requestedDivisi.length > 0 && allowedDivisi.length === 0) {
        return { items: [] };
    }

    let whereClause = `WHERE mspk_cmo <> "" AND COALESCE(mspk_divisi, 0) NOT IN (3, 6)`;
    if (!includeClosed) {
        whereClause += ` AND mspk_close = 'N'`;
    }

    const scope = buildUserScopeClause(userCtx, "mspk_sal_kode", "user_create");
    whereClause += scope.sql;
    params.push(...scope.params);

    if (allowedDivisi.length > 0) {
        whereClause += ` AND mspk_divisi IN (${allowedDivisi.map(() => "?").join(",")})`;
        params.push(...allowedDivisi);
    }
    if (cusKode && String(cusKode).trim() !== "") {
        whereClause += ` AND Mspk_cus_kode = ?`;
        params.push(String(cusKode).trim());
    }
    if (perushKode && String(perushKode).trim() !== "") {
        whereClause += ` AND mspk_perush_kode = ?`;
        params.push(String(perushKode).trim());
    }
    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (MSPK_Nomor LIKE ? OR Mspk_nama LIKE ?)`;
        params.push(like, like);
    }

    const [rows] = await db.query(
        `SELECT
            MSPK_Nomor AS Nomor,
            Mspk_nama AS Nama,
            DATE_FORMAT(Mspk_Tanggal, "%d-%m-%Y") AS Tanggal,
            mspk_divisi AS DivisiKode,
            COALESCE(v.divisi, '') AS Divisi,
            Mspk_jumlah AS Jumlah,
            Mspk_ukuran AS Ukuran,
            Mspk_kain AS Bahan,
            Mspk_jumlah_kirim AS JmlKirim,
            (Mspk_jumlah - Mspk_jumlah_kirim) AS Kurang
         FROM tmemospk
         LEFT JOIN tdivisi v ON v.kode = mspk_divisi
         ${whereClause}
         ORDER BY Mspk_Tanggal DESC, MSPK_Nomor DESC
         LIMIT 100`,
        params,
    );

    return { items: rows };
};

const validateMapGarmen = async (nomor, userCtx = { isManager: true }) => {
    const params = [String(nomor || "").trim()];
    let whereClause = `WHERE mspk_divisi NOT IN (3, 6) AND mspk_nomor = ?`;

    const scope = buildUserScopeClause(userCtx, "mspk_sal_kode", "user_create");
    whereClause += scope.sql;
    params.push(...scope.params);

    const [rows] = await db.query(
        `SELECT mspk_nomor AS Nomor, mspk_nama AS Nama
         FROM tmemospk
         ${whereClause}
         LIMIT 1`,
        params,
    );
    return rows.length > 0 ? rows[0] : null;
};

const searchSpk = async (
    keyword = "",
    page = 1,
    limit = 50,
    filterMode = "all",
    options = {},
    userCtx = { isManager: true },
) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    const cusKode = String(options?.cusKode || "").trim();
    const perushKode = String(options?.perushKode || "").trim();
    const divisi = String(options?.divisi || "").trim();

    if (divisi && divisi.split(",").every((d) => isExcludedDivisi(d))) {
        return { items: [], total: 0, page: pageNum, limit: limitNum };
    }

    let whereExtra = ` AND Divisi NOT IN (3, 6)`;
    const scope = buildUserScopeClause(userCtx, "SalKode", "UserCreate");
    whereExtra += scope.sql;
    params.push(...scope.params);

    if (cusKode) {
        whereExtra += ` AND CusKode = ?`;
        params.push(cusKode);
    }
    if (perushKode) {
        whereExtra += ` AND PerushKode = ?`;
        params.push(perushKode);
    }
    if (divisi) {
        const cleanDiv = divisi
            .split(",")
            .map((d) => d.trim())
            .filter((d) => d && !EXCLUDED_DIVISI.includes(Number(d)));
        if (cleanDiv.length > 0) {
            whereExtra += ` AND FIND_IN_SET(Divisi, ?)`;
            params.push(cleanDiv.join(","));
        }
    }
    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereExtra += ` AND (Nomor LIKE ? OR Nama LIKE ?)`;
        params.push(like, like);
    }

    let baseQuery = "";
    if (filterMode === "so") {
        baseQuery = `
            FROM (
                SELECT so_nomor AS Nomor, so_nama AS Nama, so_tanggal AS Tanggal,
                       so_jumlah AS Jumlah, so_ukuran AS Ukuran, so_kain AS Kain,
                       so_finishing AS Finishing, so_divisi AS Divisi,
                       so_cmo AS CMO, so_aktif AS Aktif,
                       so_cus_kode AS CusKode, so_perush_kode AS PerushKode,
                       so_sal_kode AS SalKode, user_create AS UserCreate
                FROM tsalesorder
                UNION ALL
                SELECT spk_nomor, spk_nama, spk_tanggal,
                       spk_jumlah, spk_ukuran, spk_kain,
                       spk_finishing, spk_divisi, spk_cmo, spk_aktif,
                       spk_cus_kode, spk_perush_kode, spk_sal_kode, user_create
                FROM tspk
                WHERE spk_is_so = 1
                UNION ALL
                SELECT mspk_nomor, mspk_nama, mspk_tanggal,
                       mspk_jumlah, mspk_ukuran, mspk_kain, mspk_finishing,
                       mspk_divisi, mspk_cmo, 'Y',
                       mspk_cus_kode, mspk_perush_kode, mspk_sal_kode, user_create
                FROM tmemospk
            ) a
            WHERE Aktif = 'Y' AND CMO <> '' ${whereExtra}
        `;
    } else {
        baseQuery = `
            FROM (
                SELECT so_nomor AS Nomor, so_nama AS Nama, so_tanggal AS Tanggal,
                       so_jumlah AS Jumlah, so_ukuran AS Ukuran, so_kain AS Kain,
                       so_finishing AS Finishing, so_divisi AS Divisi,
                       so_cmo AS CMO, so_aktif AS Aktif,
                       so_cus_kode AS CusKode, so_perush_kode AS PerushKode,
                       so_sal_kode AS SalKode, user_create AS UserCreate
                FROM tsalesorder
                UNION ALL
                SELECT spk_nomor, spk_nama, spk_tanggal,
                       spk_jumlah, spk_ukuran, spk_kain,
                       spk_finishing, spk_divisi, spk_cmo, spk_aktif,
                       spk_cus_kode, spk_perush_kode, spk_sal_kode, user_create
                FROM tspk
                UNION ALL
                SELECT mspk_nomor, mspk_nama, mspk_tanggal,
                       mspk_jumlah, mspk_ukuran, mspk_kain, mspk_finishing,
                       mspk_divisi, mspk_cmo, 'Y',
                       mspk_cus_kode, mspk_perush_kode, mspk_sal_kode, user_create
                FROM tmemospk
            ) a
            WHERE Aktif = 'Y' AND CMO <> '' ${whereExtra}
        `;
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total ${baseQuery}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT Nomor, Nama, DATE_FORMAT(Tanggal, '%Y-%m-%d') AS Tanggal,
                Jumlah, Ukuran, Kain, Finishing, Divisi, CMO, Aktif
         ${baseQuery}
         ORDER BY Tanggal DESC, Nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const searchMppb = async (
    keyword = "",
    page = 1,
    limit = 50,
    userCtx = { isManager: true },
) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    let whereClause = `WHERE m.mpb_approve = "Y"
        AND COALESCE(m.mpb_divisi, 0) NOT IN (3, 6)
        AND m.mpb_nomor NOT IN (SELECT spk_mppb FROM tspk WHERE spk_mppb <> "")`;

    const scope = buildUserScopeClause(userCtx, "p.pen_sal_kode", "m.user_create");
    whereClause += scope.sql;
    params.push(...scope.params);

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (m.mpb_nomor LIKE ? OR m.mpb_nama LIKE ?)`;
        params.push(like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total
         FROM tmpb m
         LEFT JOIN tpenawaran_hdr p ON p.pen_nomor = m.mpb_pen_nomor
         ${whereClause}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT
            m.mpb_nomor AS Nomor,
            DATE_FORMAT(m.mpb_tanggal, "%d-%m-%Y") AS Tanggal,
            m.mpb_nama AS NamaProduk,
            m.mpb_jmlorder AS Jumlah,
            m.mpb_ket AS Keterangan
         FROM tmpb m
         LEFT JOIN tpenawaran_hdr p ON p.pen_nomor = m.mpb_pen_nomor
         ${whereClause}
         ORDER BY m.mpb_nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const searchSjMemo = async (
    keyword = "",
    page = 1,
    limit = 50,
    userCtx = { isManager: true },
) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    let whereClause = `WHERE NOT EXISTS (
        SELECT 1 FROM tsj_dtl_memo dx
        INNER JOIN tmemospk mx ON mx.mspk_nomor = dx.sjd_mspk_nomor
        WHERE dx.sjd_sj_nomor = h.sj_nomor AND mx.mspk_divisi IN (3, 6)
    )`;

    if (!userCtx?.isManager) {
        const salesKode = String(userCtx?.salesKode || "").trim();
        const userNama = String(userCtx?.userNama || "").trim();
        if (!salesKode && !userNama) {
            whereClause += ` AND 1 = 0`;
        } else {
            const conds = [];
            if (userNama) {
                conds.push(`UPPER(COALESCE(h.user_create, '')) = UPPER(?)`);
                params.push(userNama);
            }
            const mapScope = buildUserScopeClause(
                userCtx,
                "mu.mspk_sal_kode",
                "mu.user_create",
            );
            conds.push(`EXISTS (
                SELECT 1 FROM tsj_dtl_memo du
                INNER JOIN tmemospk mu ON mu.mspk_nomor = du.sjd_mspk_nomor
                WHERE du.sjd_sj_nomor = h.sj_nomor
                  AND mu.mspk_divisi NOT IN (3, 6)
                  ${mapScope.sql}
            )`);
            params.push(...mapScope.params);
            whereClause += ` AND (${conds.join(" OR ")})`;
        }
    }

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (h.sj_nomor LIKE ? OR c.cus_nama LIKE ?)`;
        params.push(like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total
         FROM tsj_hdr_memo h
         LEFT JOIN tcustomer c ON h.sj_cus_kode = c.cus_kode
         ${whereClause}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT
            h.sj_nomor AS Nomor,
            DATE_FORMAT(h.sj_tanggal, "%d-%m-%Y") AS Tanggal,
            h.sj_cus_kode AS KdCus,
            c.cus_nama AS Customer
         FROM tsj_hdr_memo h
         LEFT JOIN tcustomer c ON h.sj_cus_kode = c.cus_kode
         ${whereClause}
         ORDER BY h.sj_tanggal DESC, h.sj_nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const getSjMemoMapList = async (nomorSj, userCtx = { isManager: true }) => {
    const params = [String(nomorSj || "").trim()];
    let whereClause = `WHERE d.sjd_sj_nomor = ? AND COALESCE(m.mspk_divisi, 0) NOT IN (3, 6)`;

    const scope = buildUserScopeClause(userCtx, "m.mspk_sal_kode", "m.user_create");
    whereClause += scope.sql;
    params.push(...scope.params);

    const [rows] = await db.query(
        `SELECT d.sjd_mspk_nomor AS kode, m.mspk_nama AS nama,
                d.sjd_jumlah AS jumlah, d.sjd_ukuran AS ukuran
         FROM tsj_dtl_memo d
         LEFT JOIN tmemospk m ON m.mspk_nomor = d.sjd_mspk_nomor
         ${whereClause}`,
        params,
    );
    return rows;
};

const findSjMemoByMap = async (nomorMap, userCtx = { isManager: true }) => {
    const params = [String(nomorMap || "").trim()];
    let whereClause = `WHERE d.sjd_mspk_nomor = ? AND COALESCE(m.mspk_divisi, 0) NOT IN (3, 6)`;

    const scope = buildUserScopeClause(userCtx, "m.mspk_sal_kode", "m.user_create");
    whereClause += scope.sql;
    params.push(...scope.params);

    const [rows] = await db.query(
        `SELECT DISTINCT d.sjd_sj_nomor AS nomor
         FROM tsj_dtl_memo d
         INNER JOIN tmemospk m ON m.mspk_nomor = d.sjd_mspk_nomor
         ${whereClause}`,
        params,
    );
    return rows;
};

const searchInvDc = async (keyword = "", page = 1, limit = 50) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    let whereClause = `WHERE LEFT(h.inv_nomor, 3) = "KDC" AND h.inv_cus_kode = "K-00530"`;

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (h.inv_nomor LIKE ? OR h.inv_ket LIKE ?)`;
        params.push(like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(DISTINCT h.inv_nomor) AS total
         FROM retail.tinv_hdr h
         LEFT JOIN retail.tinv_dtl d ON d.invd_inv_nomor = h.inv_nomor
         ${whereClause}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT
            h.inv_nomor AS Nomor,
            DATE_FORMAT(h.inv_tanggal, "%d-%m-%Y") AS Tanggal,
            SUM(d.invd_jumlah) AS Qty,
            h.inv_ket AS Keterangan
         FROM retail.tinv_hdr h
         LEFT JOIN retail.tinv_dtl d ON d.invd_inv_nomor = h.inv_nomor
         ${whereClause}
         GROUP BY h.inv_nomor
         ORDER BY h.inv_nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const searchSoBordirKaosan = async (keyword = "", page = 1, limit = 50) => {
    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    let whereClause = `WHERE h.sd_nomor LIKE '%.BR.%' AND IFNULL(h.sd_spk_nomor, '') = ''`;

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (h.sd_nomor LIKE ? OR h.sd_customer LIKE ? OR c.cus_nama LIKE ?)`;
        params.push(like, like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total
         FROM retail.tsodtf_hdr h
         LEFT JOIN retail.tcustomer c ON c.cus_kode = h.sd_cus_kode
         ${whereClause}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT
            h.sd_nomor AS Nomor,
            DATE_FORMAT(h.sd_tanggal, "%d-%m-%Y") AS Tanggal,
            h.sd_cus_kode AS KdCus,
            IFNULL(NULLIF(c.cus_nama, ''), h.sd_customer) AS Customer,
            IFNULL(c.cus_alamat, '') AS Alamat
         FROM retail.tsodtf_hdr h
         LEFT JOIN retail.tcustomer c ON c.cus_kode = h.sd_cus_kode
         ${whereClause}
         ORDER BY h.sd_nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const searchSoKaosan = async (
    keyword = "",
    cabKaos = "",
    page = 1,
    limit = 50,
    joKode = "",
    userKode = "",
) => {
    if (String(joKode).toUpperCase().includes("BR")) {
        return searchSoBordirKaosan(keyword, page, limit);
    }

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

    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [];
    let whereClause = `WHERE 1=1`;
    if (resolvedCabKaos) {
        whereClause += ` AND LEFT(h.so_nomor, 3) = ?`;
        params.push(resolvedCabKaos);
    }

    if (keyword && String(keyword).trim() !== "") {
        const like = `%${String(keyword).trim()}%`;
        whereClause += ` AND (h.so_nomor LIKE ? OR c.cus_nama LIKE ?)`;
        params.push(like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total
         FROM retail.tso_hdr h
         LEFT JOIN retail.tcustomer c ON c.cus_kode = h.so_cus_kode
         ${whereClause}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT
            h.so_nomor AS Nomor,
            DATE_FORMAT(h.so_tanggal, "%d-%m-%Y") AS Tanggal,
            h.so_cus_kode AS KdCus,
            c.cus_nama AS Customer,
            c.cus_alamat AS Alamat
         FROM retail.tso_hdr h
         LEFT JOIN retail.tcustomer c ON c.cus_kode = h.so_cus_kode
         ${whereClause}
         ORDER BY h.so_nomor DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const getHistoryAlokasi = async (
    cusKode,
    page = 1,
    limit = 20,
    userCtx = { isManager: true },
) => {
    if (!cusKode || String(cusKode).trim() === "") {
        return { items: [], total: 0 };
    }

    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const cleanCus = String(cusKode).trim();
    const scopeSpk = buildUserScopeClause(userCtx, "s.spk_sal_kode", "s.user_create");
    const scopeSo = buildUserScopeClause(userCtx, "so.so_sal_kode", "so.user_create");

    const params = [cleanCus, ...scopeSpk.params, cleanCus, ...scopeSo.params];

    const unionQuery = `
        SELECT DISTINCT Alamat, Toko, Kota
        FROM (
            SELECT a.Alamat AS Alamat, a.toko AS Toko, a.kota AS Kota
            FROM talokasi a
            INNER JOIN tspk s ON s.spk_nomor = a.spk_nomor
            WHERE a.alamat <> '' AND s.spk_cus_kode = ? AND s.spk_divisi NOT IN (3, 6) ${scopeSpk.sql}
            UNION ALL
            SELECT sa.soa_alamat AS Alamat, sa.soa_toko AS Toko, sa.soa_kota AS Kota
            FROM tsalesorder_alokasi sa
            INNER JOIN tsalesorder so ON so.so_nomor = sa.soa_so_nomor
            WHERE sa.soa_alamat <> '' AND so.so_cus_kode = ? AND so.so_divisi NOT IN (3, 6) ${scopeSo.sql}
        ) x
    `;

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total FROM (${unionQuery}) cnt`,
        params,
    );

    const [rows] = await db.query(
        `${unionQuery} ORDER BY Alamat LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { items: rows, total, page: pageNum, limit: limitNum };
};

const getSetoranPembayaranLookup = async (
    cusKode,
    tipe = "ALL",
    q = "",
    page = 1,
    limit = 50,
) => {
    if (!cusKode || String(cusKode).trim() === "") {
        throw new Error("Customer harus dipilih terlebih dahulu.");
    }

    const { limitNum, pageNum, offset } = parsePagination(page, limit);
    const params = [String(cusKode).trim()];
    let sqlCondition = "WHERE REPLACE(customer, ';', '') = ? ";

    if (tipe && tipe !== "ALL") {
        sqlCondition += " AND kode LIKE ? ";
        params.push(`%${String(tipe).trim()}%`);
    } else {
        sqlCondition +=
            " AND (kode LIKE '%BG%' OR kode LIKE '%CS%' OR kode LIKE '%BT%' OR kode LIKE '%PT%') ";
    }

    if (q && String(q).trim() !== "") {
        const like = `%${String(q).trim()}%`;
        sqlCondition += " AND (nomor LIKE ? OR notes LIKE ?) ";
        params.push(like, like);
    }

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total FROM terima_bayar_debet ${sqlCondition}`,
        params,
    );

    const [rows] = await db.query(
        `SELECT
            nomor AS Nomor,
            kode AS KodeBayar,
            tanggal AS Tanggal,
            debet AS Nominal,
            notes AS Notes
         FROM terima_bayar_debet
         ${sqlCondition}
         ORDER BY tanggal DESC
         LIMIT ? OFFSET ?`,
        [...params, limitNum, offset],
    );

    return { rows, items: rows, total, page: pageNum, limit: limitNum };
};

module.exports = {
    getPerusahaan,
    searchCustomer,
    getSales,
    getDivisi,
    searchJenisOrder,
    getCabangPabrik,
    getWorkshops,
    getKepentinganSpk,
    getKetPo,
    searchMintaHarga,
    searchPenawaran,
    searchPenawaranDetail,
    searchSpkProduksi,
    searchMapGarmen,
    validateMapGarmen,
    searchSpk,
    searchMppb,
    searchSjMemo,
    getSjMemoMapList,
    findSjMemoByMap,
    searchInvDc,
    searchSoKaosan,
    searchSoBordirKaosan,
    getHistoryAlokasi,
    getSetoranPembayaranLookup,
};
