const express = require("express");
const mongoose = require("mongoose");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

const PORT = process.env.PORT || 10000;
const ADMIN_KEY = process.env.ADMIN_KEY || "yagiz123";
const MONGODB_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  "mongodb://127.0.0.1:27017/oyun_sunucu";

const GUNCEL_FIYAT = 13;
const FIYAT_SURUMU = "fiyat_13_v2";

const OyunVerisiSchema = new mongoose.Schema(
  {
    _id: { type: String, default: "ana_veritabani" },
    kullanicilar: { type: mongoose.Schema.Types.Mixed, default: {} },
    Pazar: { type: mongoose.Schema.Types.Mixed, default: [] },
    islemLoglari: { type: mongoose.Schema.Types.Mixed, default: [] }
  },
  { collection: "oyun_verileri", strict: false, minimize: false }
);

const OyunVerisi =
  mongoose.models.OyunVerisi ||
  mongoose.model("OyunVerisi", OyunVerisiSchema, "oyun_verileri");

let dbBaglandi = false;

function sifreHashle(sifre) {
  return crypto.createHash("sha256").update(String(sifre)).digest("hex");
}

function telefonTemizle(tel) {
  return String(tel || "").replace(/\D/g, "");
}

function istemciIpAl(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) {
    return String(fwd).split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "bilinmiyor";
}

function durumNormal(veri) {
  const d = veri && typeof veri === "object" ? veri : {};
  return {
    silah: Number.isFinite(Number(d.silah)) ? Number(d.silah) : 1,
    altin: Math.max(0, Number.isFinite(Number(d.altin)) ? Number(d.altin) : 1000),
    banka: Math.max(0, Number.isFinite(Number(d.banka)) ? Number(d.banka) : 0),
    stok: Math.max(0, Number.isFinite(Number(d.stok)) ? Number(d.stok) : 0),
    fiyat: Math.max(1, Number.isFinite(Number(d.fiyat)) ? Number(d.fiyat) : GUNCEL_FIYAT),
    ToplamVergi: Math.max(
      0,
      Number.isFinite(Number(d.ToplamVergi ?? d.toplamVergi))
        ? Number(d.ToplamVergi ?? d.toplamVergi)
        : 0
    ),
    VergiBorcu: Math.max(
      0,
      Number.isFinite(Number(d.VergiBorcu ?? d.vergiBorcu))
        ? Number(d.VergiBorcu ?? d.vergiBorcu)
        : 0
    ),
    sonGunBitisZamani: Math.max(
      0,
      Number.isFinite(Number(d.sonGunBitisZamani)) ? Number(d.sonGunBitisZamani) : 0
    ),
    FiyatSurumu: FIYAT_SURUMU
  };
}

function istemciDurumunaCevir(durumObj) {
  const d = durumNormal(durumObj);
  return {
    gun: 1,
    altin: d.altin,
    banka: d.banka,
    stok: d.stok,
    fiyat: d.fiyat,
    toplamVergi: d.ToplamVergi,
    vergiBorcu: d.VergiBorcu,
    sonGunBitisZamani: d.sonGunBitisZamani,
    fiyatSurumu: FIYAT_SURUMU
  };
}

mongoose
  .connect(MONGODB_URI)
  .then(async () => {
    dbBaglandi = true;
    console.log("MongoDB baglantisi basarili (oyun_verileri).");
    const mevcut = await OyunVerisi.findById("ana_veritabani").lean();
    if (!mevcut) {
      await OyunVerisi.create({
        _id: "ana_veritabani",
        kullanicilar: {},
        Pazar: [],
        islemLoglari: []
      });
    }
  })
  .catch((err) => {
    console.error("MongoDB baglanti hatasi:", err.message);
  });

function logEkle(belge, mesaj) {
  if (!Array.isArray(belge.islemLoglari)) {
    belge.islemLoglari = [];
  }
  belge.islemLoglari.unshift({
    tarih: new Date().toISOString(),
    mesaj
  });
  belge.islemLoglari = belge.islemLoglari.slice(0, 100);
}

async function veriyiGetir() {
  if (dbBaglandi) {
    let doc = await OyunVerisi.findById("ana_veritabani").lean();
    if (!doc) {
      doc = {
        _id: "ana_veritabani",
        kullanicilar: {},
        Pazar: [],
        islemLoglari: []
      };
    }
    if (!doc.kullanicilar || typeof doc.kullanicilar !== "object") {
      doc.kullanicilar = {};
    }
    if (!Array.isArray(doc.islemLoglari)) {
      doc.islemLoglari = [];
    }
    return doc;
  }

  const dosyaYolu = path.join(__dirname, "veritabani.json");
  if (fs.existsSync(dosyaYolu)) {
    const ham = JSON.parse(fs.readFileSync(dosyaYolu, "utf8"));
    return {
      _id: "ana_veritabani",
      kullanicilar: ham.kullanicilar || {},
      Pazar: ham.Pazar || [],
      islemLoglari: ham.islemLoglari || []
    };
  }
  return {
    _id: "ana_veritabani",
    kullanicilar: {},
    Pazar: [],
    islemLoglari: []
  };
}

async function veriyiKaydet(doc) {
  const temizDoc = {
    _id: "ana_veritabani",
    kullanicilar: doc.kullanicilar || {},
    Pazar: doc.Pazar || [],
    islemLoglari: doc.islemLoglari || []
  };

  if (dbBaglandi) {
    await OyunVerisi.findByIdAndUpdate(
      "ana_veritabani",
      { $set: temizDoc },
      { upsert: true, new: true, strict: false }
    );
  }

  const dosyaYolu = path.join(__dirname, "veritabani.json");
  fs.writeFileSync(dosyaYolu, JSON.stringify(temizDoc, null, 2), "utf8");
}

function oyuncuEngelliMi(oyuncu) {
  return oyuncu && (oyuncu.engelli === true || oyuncu.engelli === "evet");
}

function ipKaydet(oyuncu, ip) {
  if (!ip) return;
  if (!Array.isArray(oyuncu.ipListesi)) {
    oyuncu.ipListesi = [];
  }
  if (!oyuncu.ipListesi.includes(ip)) {
    oyuncu.ipListesi.push(ip);
  }
}

function sifreDogruMu(oyuncu, sifre) {
  if (!oyuncu || !sifre) return false;
  const girilenHash = sifreHashle(sifre);
  if (oyuncu.sifreHash && String(oyuncu.sifreHash) === girilenHash) {
    return true;
  }
  if (oyuncu.sifre && String(oyuncu.sifre) === String(sifre)) {
    return true;
  }
  return false;
}

function adminYetkiKontrol(req, res, next) {
  const authHeader = req.headers["authorization"];
  const bearerToken =
    authHeader && String(authHeader).startsWith("Bearer ")
      ? String(authHeader).slice(7).trim()
      : null;

  const anahtar =
    req.headers["x-admin-key"] ||
    bearerToken ||
    req.query.adminKey ||
    req.query.sifre ||
    req.query.key ||
    (req.body && (req.body.adminKey || req.body.sifre || req.body.key));

  if (!anahtar || String(anahtar) !== String(ADMIN_KEY)) {
    return res.status(401).json({ ok: false, hata: "Gecersiz admin anahtari" });
  }
  next();
}

function oyuncuAltininiAl(k) {
  const durum = k.durum && typeof k.durum === "object" ? k.durum : {};
  const icVeri = k.veri && typeof k.veri === "object" ? k.veri : {};
  const deger =
    durum.altin ??
    durum.Altin ??
    k.altin ??
    k.Altin ??
    icVeri.altin ??
    0;
  const sayi = Number(deger);
  return Number.isFinite(sayi) ? sayi : 0;
}

function oyuncuVergisiniAl(k) {
  const durum = k.durum && typeof k.durum === "object" ? k.durum : {};
  const icVeri = k.veri && typeof k.veri === "object" ? k.veri : {};
  const deger =
    durum.VergiBorcu ??
    durum.vergiBorcu ??
    durum.vergi ??
    k.VergiBorcu ??
    k.vergiBorcu ??
    k.vergi ??
    icVeri.VergiBorcu ??
    icVeri.vergiBorcu ??
    0;
  const sayi = Number(deger);
  return Number.isFinite(sayi) ? sayi : 0;
}

function oyunculariBicimlendir(kullanicilarObj) {
  const liste = [];
  const ipHaritasi = {};

  for (const [kullaniciAdi, u] of Object.entries(kullanicilarObj || {})) {
    const k = u && typeof u === "object" ? u : {};

    const altin = oyuncuAltininiAl(k);
    const vergiBorcu = oyuncuVergisiniAl(k);
    const engelli = oyuncuEngelliMi(k);
    const telefon = k.telefon || k.tel || "-";

    const hamIp = Array.isArray(k.ipListesi)
      ? k.ipListesi
      : k.ip
      ? [k.ip]
      : [];
    const ipListesi = hamIp
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          return item.ip || item.adres || JSON.stringify(item);
        }
        return String(item);
      })
      .filter(Boolean);

    for (const ip of ipListesi) {
      if (!ipHaritasi[ip]) ipHaritasi[ip] = [];
      if (!ipHaritasi[ip].includes(kullaniciAdi)) {
        ipHaritasi[ip].push(kullaniciAdi);
      }
    }

    liste.push({
      kullaniciAdi,
      telefon,
      altin,
      vergiBorcu,
      ipListesi,
      engelli
    });
  }

  const cokluIp = Object.entries(ipHaritasi)
    .filter(([, oyuncular]) => oyuncular.length > 1)
    .map(([ip, oyuncular]) => ({ ip, oyuncular }));

  return { liste, cokluIp };
}

async function ozetYanitiOlustur(res) {
  const doc = await veriyiGetir();
  const { liste, cokluIp } = oyunculariBicimlendir(doc.kullanicilar);
  return res.json({
    ok: true,
    oyuncular: liste,
    cokluIp,
    islemLoglari: doc.islemLoglari || []
  });
}

function oyuncuAnahtariniBul(kullanicilarObj, arananAd) {
  const temiz = String(arananAd || "").trim();
  if (!temiz) return null;
  if (kullanicilarObj[temiz]) return temiz;
  const kucuk = temiz.toLowerCase();
  if (kullanicilarObj[kucuk]) return kucuk;
  return (
    Object.keys(kullanicilarObj).find(
      (anahtar) => String(anahtar).trim().toLowerCase() === kucuk
    ) || null
  );
}

async function mudahaleIsle(req, res) {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const query = req.query && typeof req.query === "object" ? req.query : {};

  const hamAd =
    body.kullaniciAdi ??
    body.hedefOyuncu ??
    body.oyuncu ??
    body.oyuncuAdi ??
    body.kullanici_adi ??
    body.seciliOyuncu ??
    body.hedef ??
    body.ad ??
    body.username ??
    query.kullaniciAdi ??
    query.hedefOyuncu ??
    query.oyuncu ??
    query.ad ??
    "";

  const islem = String(
    body.islem ??
      body.tur ??
      body.tip ??
      body.aksiyon ??
      body.action ??
      query.islem ??
      ""
  )
    .trim()
    .toLowerCase();

  if (!String(hamAd).trim()) {
    return res.status(400).json({ ok: false, hata: "Oyuncu adi eksik" });
  }

  const doc = await veriyiGetir();
  const gercekAd = oyuncuAnahtariniBul(doc.kullanicilar, hamAd);
  if (!gercekAd) {
    return res.status(404).json({ ok: false, hata: "Oyuncu bulunamadi" });
  }

  const oyuncu = doc.kullanicilar[gercekAd];
  if (!oyuncu.durum || typeof oyuncu.durum !== "object") {
    oyuncu.durum = {};
  }

  if (
    islem === "altin" ||
    islem === "altin_guncelle" ||
    islem === "altin_ekle" ||
    islem === "altin_cikar" ||
    (islem === "" && (body.miktar !== undefined || body.altin !== undefined))
  ) {
    const hamMiktar = Number(body.miktar ?? body.altin ?? query.miktar ?? 0);
    if (Number.isNaN(hamMiktar)) {
      return res.status(400).json({ ok: false, hata: "Gecersiz altin miktari" });
    }
    const fark = islem === "altin_cikar" ? -Math.abs(hamMiktar) : hamMiktar;
    const mevcutAltin = oyuncuAltininiAl(oyuncu);
    const yeniAltin = Math.max(0, mevcutAltin + fark);
    oyuncu.durum.altin = yeniAltin;
    oyuncu.altin = yeniAltin;
    logEkle(
      doc,
      `${gercekAd} altin guncellendi (${fark >= 0 ? "+" : ""}${fark} -> ${yeniAltin})`
    );
    await veriyiKaydet(doc);
    return res.json({ ok: true, yeniAltin, altin: yeniAltin });
  }

  if (
    islem === "vergi_sil" ||
    islem === "vergi" ||
    islem === "vergi_borcu_sil" ||
    islem === "vergiborcususil"
  ) {
    oyuncu.durum.VergiBorcu = 0;
    oyuncu.durum.vergiBorcu = 0;
    oyuncu.VergiBorcu = 0;
    oyuncu.vergiBorcu = 0;
    logEkle(doc, `${gercekAd} vergi borcu silindi`);
    await veriyiKaydet(doc);
    return res.json({ ok: true, vergiBorcu: 0 });
  }

  if (
    islem === "engel" ||
    islem === "engelle" ||
    islem === "engel_kaldir" ||
    islem === "engellikaddir" ||
    islem === "engelkaldir" ||
    (islem === "" && body.engelli !== undefined)
  ) {
    const yeniEngel =
      body.engelli !== undefined
        ? Boolean(body.engelli)
        : islem.includes("kaldir")
        ? false
        : !oyuncuEngelliMi(oyuncu);
    oyuncu.engelli = yeniEngel;
    logEkle(
      doc,
      `${gercekAd} ${yeniEngel ? "engellendi" : "engeli kaldirildi"}`
    );
    await veriyiKaydet(doc);
    return res.json({ ok: true, engelli: yeniEngel });
  }

  return res.status(400).json({ ok: false, hata: "Bilinmeyen mudahale islemi" });
}

app.use(express.static(__dirname));

app.get("/", (req, res) => {
  const indexYolu = path.join(__dirname, "index.html");
  if (fs.existsSync(indexYolu)) {
    return res.sendFile(indexYolu);
  }
  res.send("Oyun sunucusu calisiyor.");
});

app.get("/panel-yagiz", (req, res) => {
  const adminYolu = path.join(__dirname, "admin.html");
  if (fs.existsSync(adminYolu)) {
    return res.sendFile(adminYolu);
  }
  res.status(404).send("admin.html bulunamadi.");
});

app.get("/ozet", adminYetkiKontrol, async (req, res) => {
  try {
    await ozetYanitiOlustur(res);
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.get("/api/admin/ozet", adminYetkiKontrol, async (req, res) => {
  try {
    await ozetYanitiOlustur(res);
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/mudahale", adminYetkiKontrol, async (req, res) => {
  try {
    await mudahaleIsle(req, res);
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/api/admin/mudahale", adminYetkiKontrol, async (req, res) => {
  try {
    await mudahaleIsle(req, res);
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/api/kayit", async (req, res) => {
  try {
    const kullaniciAdi = String(req.body?.kullaniciAdi || "")
      .trim()
      .toLowerCase();
    const sifre = String(req.body?.sifre || "");
    const telefon = String(req.body?.telefon || "").trim();
    const gelenDurum = req.body?.durum;

    if (!/^[a-z0-9_]{3,16}$/.test(kullaniciAdi)) {
      return res.status(400).json({
        ok: false,
        hata: "Kullanıcı adı 3-16 karakter (harf, rakam veya alt çizgi) olmalıdır."
      });
    }
    if (sifre.length < 4) {
      return res.status(400).json({
        ok: false,
        hata: "Şifre en az 4 karakter olmalıdır."
      });
    }

    const doc = await veriyiGetir();
    if (doc.kullanicilar[kullaniciAdi]) {
      return res.status(409).json({
        ok: false,
        hata: "Bu kullanıcı adı zaten kayıtlı. Giriş Yap'ı kullan."
      });
    }

    const ilkDurum = durumNormal(
      gelenDurum
        ? {
            ...gelenDurum,
            ToplamVergi: gelenDurum.toplamVergi ?? gelenDurum.ToplamVergi,
            VergiBorcu: gelenDurum.vergiBorcu ?? gelenDurum.VergiBorcu
          }
        : null
    );

    const yeniKayit = {
      sifreHash: sifreHashle(sifre),
      telefon,
      ipListesi: [istemciIpAl(req)],
      engelli: false,
      durum: ilkDurum
    };

    doc.kullanicilar[kullaniciAdi] = yeniKayit;
    logEkle(doc, `${kullaniciAdi} yeni hesap olusturdu`);
    await veriyiKaydet(doc);

    res.json({
      ok: true,
      kullaniciAdi,
      durum: istemciDurumunaCevir(ilkDurum)
    });
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/api/giris", async (req, res) => {
  try {
    const kullaniciAdi = String(req.body?.kullaniciAdi || "")
      .trim()
      .toLowerCase();
    const sifre = String(req.body?.sifre || "");

    const doc = await veriyiGetir();
    const oyuncu = doc.kullanicilar[kullaniciAdi];

    if (!oyuncu || !sifreDogruMu(oyuncu, sifre)) {
      return res.status(401).json({
        ok: false,
        hata: "Kullanıcı adı veya şifre hatalı."
      });
    }

    if (oyuncuEngelliMi(oyuncu)) {
      return res.status(403).json({
        ok: false,
        hata: "Hesabınız engellendi."
      });
    }

    oyuncu.sifreHash = sifreHashle(sifre);
    delete oyuncu.sifre;
    ipKaydet(oyuncu, istemciIpAl(req));
    oyuncu.durum = durumNormal(oyuncu.durum);

    await veriyiKaydet(doc);

    res.json({
      ok: true,
      kullaniciAdi,
      durum: istemciDurumunaCevir(oyuncu.durum)
    });
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/api/sifre-sifirla", async (req, res) => {
  try {
    const kullaniciAdi = String(req.body?.kullaniciAdi || "")
      .trim()
      .toLowerCase();
    const telefon = telefonTemizle(req.body?.telefon);
    const yeniSifre = String(req.body?.yeniSifre || "");

    if (yeniSifre.length < 4) {
      return res.status(400).json({
        ok: false,
        hata: "Yeni şifre en az 4 karakter olmalıdır."
      });
    }

    const doc = await veriyiGetir();
    const oyuncu = doc.kullanicilar[kullaniciAdi];
    if (!oyuncu) {
      return res.status(404).json({ ok: false, hata: "Oyuncu bulunamadı." });
    }

    if (!telefon || telefonTemizle(oyuncu.telefon) !== telefon) {
      return res.status(400).json({
        ok: false,
        hata: "Kayıtlı telefon numarası eşleşmedi."
      });
    }

    oyuncu.sifreHash = sifreHashle(yeniSifre);
    delete oyuncu.sifre;
    logEkle(doc, `${kullaniciAdi} sifresini yeniledi`);
    await veriyiKaydet(doc);

    res.json({ ok: true, mesaj: "Şifreniz başarıyla yenilendi." });
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/api/senkronize", async (req, res) => {
  try {
    const kullaniciAdi = String(req.body?.kullaniciAdi || "")
      .trim()
      .toLowerCase();
    const sifre = String(req.body?.sifre || "");
    const gelenDurum = req.body?.durum;

    const doc = await veriyiGetir();
    const oyuncu = doc.kullanicilar[kullaniciAdi];

    if (!oyuncu || !sifreDogruMu(oyuncu, sifre)) {
      return res.status(401).json({ ok: false, hata: "Yetkisiz istek" });
    }

    if (oyuncuEngelliMi(oyuncu)) {
      return res.status(403).json({ ok: false, hata: "Hesabınız engellendi." });
    }

    ipKaydet(oyuncu, istemciIpAl(req));

    if (gelenDurum && typeof gelenDurum === "object") {
      oyuncu.durum = durumNormal({
        ...oyuncu.durum,
        ...gelenDurum,
        ToplamVergi: gelenDurum.toplamVergi ?? gelenDurum.ToplamVergi,
        VergiBorcu: gelenDurum.vergiBorcu ?? gelenDurum.VergiBorcu
      });
      await veriyiKaydet(doc);
    }

    res.json({
      ok: true,
      durum: istemciDurumunaCevir(oyuncu.durum)
    });
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.get("/api/admin/veriler", adminYetkiKontrol, async (req, res) => {
  try {
    await ozetYanitiOlustur(res);
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/api/admin/altin", adminYetkiKontrol, async (req, res) => {
  try {
    const { kullaniciAdi, miktar } = req.body;
    const fark = Number(miktar);
    if (!kullaniciAdi || Number.isNaN(fark)) {
      return res.status(400).json({ ok: false, hata: "Eksik veya gecersiz bilgi" });
    }

    const doc = await veriyiGetir();
    const oyuncu = doc.kullanicilar[kullaniciAdi];
    if (!oyuncu) {
      return res.status(404).json({ ok: false, hata: "Oyuncu bulunamadi" });
    }

    if (!oyuncu.durum || typeof oyuncu.durum !== "object") {
      oyuncu.durum = {};
    }
    const mevcutAltin = Number(oyuncu.durum.altin ?? oyuncu.altin ?? 0);
    const yeniAltin = Math.max(0, mevcutAltin + fark);
    oyuncu.durum.altin = yeniAltin;

    logEkle(
      doc,
      `${kullaniciAdi} altin guncellendi (${fark >= 0 ? "+" : ""}${fark} -> ${yeniAltin})`
    );
    await veriyiKaydet(doc);

    res.json({ ok: true, yeniAltin });
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/api/admin/vergi-sil", adminYetkiKontrol, async (req, res) => {
  try {
    const { kullaniciAdi } = req.body;
    const doc = await veriyiGetir();
    const oyuncu = doc.kullanicilar[kullaniciAdi];
    if (!oyuncu) {
      return res.status(404).json({ ok: false, hata: "Oyuncu bulunamadi" });
    }

    if (!oyuncu.durum || typeof oyuncu.durum !== "object") {
      oyuncu.durum = {};
    }
    oyuncu.durum.VergiBorcu = 0;

    logEkle(doc, `${kullaniciAdi} vergi borcu silindi`);
    await veriyiKaydet(doc);

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.post("/api/admin/engel", adminYetkiKontrol, async (req, res) => {
  try {
    const { kullaniciAdi, engelli } = req.body;
    const doc = await veriyiGetir();
    const oyuncu = doc.kullanicilar[kullaniciAdi];
    if (!oyuncu) {
      return res.status(404).json({ ok: false, hata: "Oyuncu bulunamadi" });
    }

    oyuncu.engelli = Boolean(engelli);

    logEkle(
      doc,
      `${kullaniciAdi} ${oyuncu.engelli ? "engellendi" : "engeli kaldirildi"}`
    );
    await veriyiKaydet(doc);

    res.json({ ok: true, engelli: oyuncu.engelli });
  } catch (err) {
    res.status(500).json({ ok: false, hata: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Sunucu ${PORT} portunda calisiyor.`);
});