const TIER_PLAFON = [
    {
        kategori: "PRIORITAS",
        min: 250_000_000,
        approver: "DIREKTUR",
        statusPending: "PENDING_DIREKSI",
    },
    {
        kategori: "LARGE",
        min: 100_000_000,
        approver: "DIREKTUR",
        statusPending: "PENDING_DIREKSI",
    },
    {
        kategori: "MEDIUM",
        min: 50_000_000,
        approver: "DIREKTUR",
        statusPending: "PENDING_DIREKSI",
    },
    {
        kategori: "SMALL",
        min: 10_000_000,
        approver: "MM",
        statusPending: "PENDING_MANAGER",
    },
    {
        kategori: "EXTRA SMALL",
        min: 0,
        approver: "MM",
        statusPending: "PENDING_MANAGER",
    },
];

const BATAS_PLAFON_DIREKTUR = Math.min(
    ...TIER_PLAFON.filter((t) => t.approver === "DIREKTUR").map((t) => t.min),
);

const getTierPlafon = (plafon) => {
    const p = Number(plafon) || 0;
    if (p <= 0) return null;
    return TIER_PLAFON.find((t) => p >= t.min) || null;
};

const hitungNilaiOrder = (header = {}) => {
    const divisi = String(header.spk_divisi || "").charAt(0);
    const qty = Number(header.spk_jumlah || 0);
    const harga = Number(header.spk_harga || 0);
    const panjang = Number(header.spk_panjang || 0);
    const lebar = Number(header.spk_lebar || 0);

    let multiplier = qty;
    if (divisi === "1" && panjang > 0) {
        multiplier = qty * panjang;
    } else if (divisi === "5" && panjang > 0 && lebar > 0) {
        multiplier = qty * panjang * lebar;
    }
    return Math.round(multiplier * harga * 100) / 100;
};

const getSisaPiutangCustomer = async (connOrDb, kodeCari) => {
    if (!kodeCari) return 0;
    const [rows] = await connOrDb.query(
        `SELECT IFNULL(
            SUM(p.debet) - SUM(IFNULL((
                SELECT SUM(d.kredit)
                FROM piutang_kredit_detail d
                INNER JOIN piutang_kredit_header h ON h.nomor = d.nomor
                WHERE d.nota = p.nota
            ), 0)),
            0
        ) AS sisa_piutang
        FROM piutang_debet p
        WHERE p.flag = 0 AND p.is_writeoff = 0
          AND p.customer IN (
              SELECT cus_kode FROM tcustomer WHERE cus_kodei = ? OR cus_kode = ?
          )`,
        [kodeCari, kodeCari],
    );
    return Math.max(0, Number(rows[0]?.sisa_piutang || 0));
};

const getTunggakanCustomer = async (connOrDb, cusKode) => {
    if (!cusKode) return 0;
    const [rows] = await connOrDb.query(
        `SELECT COUNT(p.Nota) AS jmlTunggakan
         FROM piutang_debet p
         WHERE p.flag = 0 AND p.is_writeoff = 0 AND (p.debet - p.kredit) > 100
           AND DATEDIFF(CURDATE(), p.tanggal) > 90
           AND p.nota NOT IN (
               SELECT x.inv_nomor FROM tinv_hdr x WHERE x.INV_Keterangan LIKE "%INV YG DIKIRIM%"
           )
           AND p.customer = ?`,
        [cusKode],
    );
    return Number(rows[0]?.jmlTunggakan || 0);
};

// ponytail: plafon <= 0 dianggap tanpa limit (sesuai // wajibPlafon Manksi);
// jika nantinya plafon wajib > 0, ganti guard `plafonLimit > 0` jadi wajib.
const checkPlafonSo = async (
    connOrDb,
    cusKode,
    nilaiOrder = 0,
    { allowPasif = false } = {},
) => {
    if (!cusKode) throw new Error("Customer belum diisi.");

    const [rows] = await connOrDb.query(
        `SELECT cus_kode, cus_nama, cus_kodei, cus_aktif, cus_piutang, cus_plafon, cus_plafon_acc
         FROM tcustomer WHERE cus_kode = ?`,
        [cusKode],
    );
    if (!rows || rows.length === 0) {
        throw new Error("Kode customer ini belum ada.");
    }
    const customer = rows[0];

    if (!allowPasif && Number(customer.cus_aktif) === 1) {
        const acc = String(customer.cus_plafon_acc || "");
        if (acc.startsWith("PENDING")) {
            const target = acc === "PENDING_DIREKSI" ? "Direktur" : "MM";
            throw new Error(`Status customer ini pasif (Plafon menunggu ACC ${target}).`);
        }
        throw new Error("Status customer ini pasif.");
    }

    const plafonLimit = Number(customer.cus_plafon || 0);
    const tier = getTierPlafon(plafonLimit);
    const kodeCari = customer.cus_kodei || cusKode;
    const sisaPiutang = await getSisaPiutangCustomer(connOrDb, kodeCari);
    const tunggakan90 =
        customer.cus_piutang !== "N"
            ? await getTunggakanCustomer(connOrDb, cusKode)
            : 0;

    const orderNominal = Math.max(0, Number(nilaiOrder || 0));
    const totalBeban = Math.round((sisaPiutang + orderNominal) * 100) / 100;
    const isOverPlafon = plafonLimit > 0 && totalBeban > plafonLimit;
    const sisaPlafon = plafonLimit > 0 ? Math.max(0, plafonLimit - sisaPiutang) : 0;
    const butuhPin = isOverPlafon || tunggakan90 > 0;

    return {
        cusKode,
        plafonLimit,
        kategori: tier?.kategori || "",
        approver: tier?.approver || "",
        sisaPiutang,
        sisaPlafon,
        nilaiOrder: orderNominal,
        totalBeban,
        isOverPlafon,
        tunggakan90,
        butuhPin,
    };
};

module.exports = {
    TIER_PLAFON,
    BATAS_PLAFON_DIREKTUR,
    getTierPlafon,
    hitungNilaiOrder,
    getSisaPiutangCustomer,
    getTunggakanCustomer,
    checkPlafonSo,
};
