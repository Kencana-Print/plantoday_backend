const db = require("../config/dbPenawaran");

// Porting logic kapasitas tanggal Manksi
// (manksi_backend/src/services/ppic/penjadwalanPpicFormService.js
//  cekKapasitasTanggal + hitungBebanPeriode + getSmvMap, dan
//  planningSpkFormService.js getMpByBagian) untuk dipakai form
// Permintaan Harga PlanToday: peringatan kapasitas Divisi 4 (Garmen)
// berdasarkan Tgl Rencana Kirim + Jenis Order + Qty.
//
// Semua tabel penjadwalan/SO/SPK/MAP/PraOrder/SMV berada di schema
// yang sama dengan pool dbPenawaran (kencanaprint) seperti di
// salesOrderService; hrd2.tkaryawan diakses qualified schema.

const KAPASITAS_CABANG = "P04";
const KAPASITAS_BAGIAN = [
    "JAHIT A",
    "JAHIT B",
    "JAHIT C",
    "JAHIT G",
    "JAHIT K",
    "PREPARATION",
];
const OPERATOR_BERLAKU_SAMPAI = "2026-12-31";
const SEWING_DEFAULT_HARI = 6;
const SEWING_DEFAULT_JAM = 6.5;
const BATAS_HAMPIR_PENUH = 90;

// MP = jumlah operator aktif per bagian jahit (hrd2.tkaryawan)
const getMpByBagian = async (bagianList) => {
    if (!bagianList.length) return {};
    const [rows] = await db.query(
        `SELECT k.kar_bagian AS bagian, COUNT(*) AS mp
         FROM hrd2.tkaryawan k
         WHERE k.kar_status_aktif = 1
           AND k.kar_pab_kode = 'P04'
           AND k.kar_dep_kode = 'PRD2'
           AND k.kar_jab_kode = 'OPR'
           AND k.kar_bagian IN (?)
         GROUP BY k.kar_bagian`,
        [bagianList],
    );
    const map = {};
    for (const r of rows) map[r.bagian] = Number(r.mp) || 0;
    return map;
};

const getSmvMap = async () => {
    try {
        const [rows] = await db.query(
            `SELECT smv_jo_kode AS jo, smv_menit AS menit
             FROM tsmv_jenisorder WHERE smv_cab = ?`,
            [KAPASITAS_CABANG],
        );
        const smv = {};
        for (const r of rows) {
            smv[String(r.jo).toUpperCase()] =
                r.menit === null ? null : Number(r.menit);
        }
        return smv;
    } catch (e) {
        // Tabel SMV belum ada di environment ini (mis. DB lokal):
        // semua jenis order dianggap belum ada SMV-nya, sama seperti
        // perlakuan Manksi saat data SMV tidak tersedia.
        console.warn("SMV jenis order tidak tersedia:", e.message);
        return {};
    }
};

// Beban (menit) per periode Komitmen Kirim. Baris Pra Order murni
// (belum jadi MAP/SO) dibaca jenis ordernya dari tpraorder_hdr.
// `kecuali` dipakai saat mengecek sebuah dokumen supaya bebannya
// sendiri tidak terhitung dua kali. Sama persis dengan Manksi.
const hitungBebanPeriode = async (nomorList, smv, kecuali = {}) => {
    const { proNomor = null, soNomor = null, mapNomor = null } = kecuali;
    const hasil = {};
    for (const n of nomorList) hasil[n] = { bebanMenit: 0, tanpaSmvPcs: 0 };
    if (!nomorList.length) return hasil;

    const tambah = (rows) => {
        for (const r of rows) {
            const pcs = Number(r.rencana) || 0;
            const menit = r.jo ? smv[r.jo] : null;
            if (menit === null || menit === undefined)
                hasil[r.nomor].tanpaSmvPcs += pcs;
            else hasil[r.nomor].bebanMenit += pcs * menit;
        }
    };

    const [rows] = await db.query(
        `SELECT d.pjwd_pjw_nomor AS nomor,
                UPPER(COALESCE(so.so_jo_kode, sp.spk_jo_kode, mp.MSpk_jo_kode)) AS jo,
                SUM(d.pjwd_rencana) AS rencana
         FROM tpenjadwalan_ppic_dtl d
         LEFT JOIN tsalesorder sm
           ON sm.so_memo = d.pjwd_map_nomor
           AND sm.so_aktif = 'Y'
           AND d.pjwd_so_nomor IS NULL
           AND sm.so_nomor = (
             SELECT MIN(x.so_nomor) FROM tsalesorder x
             WHERE x.so_memo = d.pjwd_map_nomor AND x.so_aktif = 'Y')
         LEFT JOIN tsalesorder so
           ON so.so_nomor = COALESCE(d.pjwd_so_nomor, sm.so_nomor)
         LEFT JOIN tspk sp
           ON sp.spk_nomor = CONVERT(COALESCE(d.pjwd_so_nomor, sm.so_nomor) USING latin1)
           AND sp.spk_is_so = 0
           AND so.so_nomor IS NULL
         LEFT JOIN tmemospk mp
           ON mp.mspk_nomor = CONVERT(d.pjwd_map_nomor USING latin1)
           AND sm.so_nomor IS NULL
         WHERE d.pjwd_pjw_nomor IN (?)
           AND NOT (d.pjwd_pro_nomor IS NOT NULL
                    AND d.pjwd_so_nomor IS NULL AND d.pjwd_map_nomor IS NULL)
           ${soNomor ? "AND (d.pjwd_so_nomor IS NULL OR d.pjwd_so_nomor <> ?)" : ""}
           ${
               mapNomor
                   ? "AND (d.pjwd_map_nomor IS NULL OR d.pjwd_map_nomor <> ? OR d.pjwd_so_nomor IS NOT NULL)"
                   : ""
           }
         GROUP BY d.pjwd_pjw_nomor, jo`,
        [nomorList, ...(soNomor ? [soNomor] : []), ...(mapNomor ? [mapNomor] : [])],
    );
    tambah(rows);

    try {
        const [proRows] = await db.query(
            `SELECT d.pjwd_pjw_nomor AS nomor,
                    UPPER(pr.pro_jo_kode) AS jo,
                    SUM(d.pjwd_rencana) AS rencana
             FROM tpenjadwalan_ppic_dtl d
             LEFT JOIN tpraorder_hdr pr ON pr.pro_nomor = d.pjwd_pro_nomor
             WHERE d.pjwd_pjw_nomor IN (?)
               AND d.pjwd_pro_nomor IS NOT NULL
               AND d.pjwd_so_nomor IS NULL AND d.pjwd_map_nomor IS NULL
               ${proNomor ? "AND d.pjwd_pro_nomor <> ?" : ""}
             GROUP BY d.pjwd_pjw_nomor, jo`,
            proNomor ? [nomorList, proNomor] : [nomorList],
        );
        tambah(proRows);
    } catch (e) {
        console.error("Gagal hitung beban Pra Order di periode:", e);
    }
    return hasil;
};

const kapasitasMenitDari = async () => {
    const perBagian = await getMpByBagian(KAPASITAS_BAGIAN);
    const operator = Object.values(perBagian).reduce((s, n) => s + n, 0);
    if (!(operator > 0)) return null;
    return operator * SEWING_DEFAULT_HARI * SEWING_DEFAULT_JAM * 60;
};

const hitungStatus = ({joKode, qty, bebanMenit, kapasitasMenit, smv}) => {
    const jo = String(joKode || "")
        .trim()
        .toUpperCase();
    const menitJo = jo ? smv[jo] : null;
    const smvKosong = menitJo === null || menitJo === undefined;
    const bebanSendiri = smvKosong ? 0 : (Number(qty) || 0) * menitJo;
    const total = bebanMenit + bebanSendiri;
    const persenSesudah = (total / kapasitasMenit) * 100;
    let status = "AMAN";
    if (persenSesudah > 100) status = "MELEBIHI";
    else if (persenSesudah > BATAS_HAMPIR_PENUH) status = "HAMPIR_PENUH";
    return {
        status,
        bebanSendiriMenit: bebanSendiri,
        sisaMenit: kapasitasMenit - total,
        persenSebelum: Math.round((bebanMenit / kapasitasMenit) * 1000) / 10,
        persenSesudah: Math.round(persenSesudah * 10) / 10,
        smvKosong,
    };
};

// Peringatan kapasitas saat memilih Tgl Rencana Kirim (hanya Divisi 4).
// status: TIDAK_BERLAKU | PERIODE_TIDAK_ADA | KAPASITAS_BELUM_ADA |
// AMAN | HAMPIR_PENUH | MELEBIHI
const cekKapasitasTanggal = async ({
    divisi,
    tanggal,
    qty,
    joKode,
    proNomor,
    soNomor,
    mapNomor,
    cab,
}) => {
    const tgl = String(tanggal || "").substring(0, 10);
    if (
        String(divisi) !== "4" ||
        (cab && String(cab) !== KAPASITAS_CABANG) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(tgl)
    ) {
        return { status: "TIDAK_BERLAKU" };
    }

    const [[per]] = await db.query(
        `SELECT pjw_nomor AS nomor,
                DATE_FORMAT(pjw_tgl1, '%Y-%m-%d') AS tgl1,
                DATE_FORMAT(pjw_tgl2, '%Y-%m-%d') AS tgl2
         FROM tpenjadwalan_ppic_hdr
         WHERE pjw_cab = ? AND pjw_divisi = ? AND pjw_close = 'N'
           AND ? BETWEEN pjw_tgl1 AND pjw_tgl2
         ORDER BY pjw_tgl1 LIMIT 1`,
        [KAPASITAS_CABANG, 4, tgl],
    );
    if (!per) return { status: "PERIODE_TIDAK_ADA" };
    if (per.tgl1 > OPERATOR_BERLAKU_SAMPAI) {
        return { status: "KAPASITAS_BELUM_ADA", periode: per };
    }

    const kapasitasMenit = await kapasitasMenitDari();
    if (!kapasitasMenit) return { status: "KAPASITAS_BELUM_ADA", periode: per };

    const smv = await getSmvMap();
    const beban = await hitungBebanPeriode([per.nomor], smv, {
        proNomor: proNomor || null,
        soNomor: soNomor || null,
        mapNomor: mapNomor || null,
    });
    const bebanMenit = beban[per.nomor].bebanMenit;

    return {
        ...hitungStatus({ joKode, qty, bebanMenit, kapasitasMenit, smv }),
        periode: per,
        kapasitasMenit,
        bebanMenit,
    };
};

// Varian rentang tanggal untuk date picker: status kapasitas per hari
// dalam rentang. Periode, SMV, operator, dan beban dimuat sekali,
// lalu status tiap hari dihitung secara aritmetika.
const cekKapasitasRentang = async ({
    divisi,
    startDate,
    endDate,
    qty,
    joKode,
    proNomor,
    soNomor,
    mapNomor,
    cab,
}) => {
    const tglAwal = String(startDate || "").substring(0, 10);
    const tglAkhir = String(endDate || "").substring(0, 10);
    if (
        String(divisi) !== "4" ||
        (cab && String(cab) !== KAPASITAS_CABANG) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(tglAwal) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(tglAkhir) ||
        tglAkhir < tglAwal
    ) {
        return { status: "TIDAK_BERLAKU", days: [], fullDates: [] };
    }

    const [periodenya] = await db.query(
        `SELECT pjw_nomor AS nomor,
                DATE_FORMAT(pjw_tgl1, '%Y-%m-%d') AS tgl1,
                DATE_FORMAT(pjw_tgl2, '%Y-%m-%d') AS tgl2
         FROM tpenjadwalan_ppic_hdr
         WHERE pjw_cab = ? AND pjw_divisi = ? AND pjw_close = 'N'
           AND pjw_tgl2 >= ? AND pjw_tgl1 <= ?
         ORDER BY pjw_tgl1`,
        [KAPASITAS_CABANG, 4, tglAwal, tglAkhir],
    );

    const kapasitasMenit = periodenya.length ? await kapasitasMenitDari() : null;
    const smv = await getSmvMap();
    const beban = periodenya.length
        ? await hitungBebanPeriode(
              periodenya.map((p) => p.nomor),
              smv,
              {
                  proNomor: proNomor || null,
                  soNomor: soNomor || null,
                  mapNomor: mapNomor || null,
              },
          )
        : {};

    const days = [];
    const cursor = new Date(`${tglAwal}T00:00:00`);
    const akhir = new Date(`${tglAkhir}T00:00:00`);
    while (cursor <= akhir) {
        const tgl = cursor.toISOString().substring(0, 10);
        const per = periodenya.find((p) => tgl >= p.tgl1 && tgl <= p.tgl2);
        let status;
        if (!per) status = "PERIODE_TIDAK_ADA";
        else if (per.tgl1 > OPERATOR_BERLAKU_SAMPAI || !kapasitasMenit)
            status = "KAPASITAS_BELUM_ADA";
        else
            status = hitungStatus({
                joKode,
                qty,
                bebanMenit: beban[per.nomor]?.bebanMenit || 0,
                kapasitasMenit,
                smv,
            }).status;
        days.push({ tanggal: tgl, status, periode: per ? per.nomor : null });
        cursor.setDate(cursor.getDate() + 1);
    }

    return {
        status: "OK",
        days,
        fullDates: days.filter((d) => d.status === "MELEBIHI").map((d) => d.tanggal),
    };
};

module.exports = {
    cekKapasitasTanggal,
    cekKapasitasRentang,
    // diekspos untuk test/manual check bila diperlukan
    getSmvMap,
    hitungBebanPeriode,
};
