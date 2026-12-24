const express = require("express");
const mongoose = require("mongoose");
const path = require("path");
const fs = require("fs");

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || "yagiz123";
const MONGODB_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  "mongodb://127.0.0.1:27017/oyun_sunucu";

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

function adminYetkiKontrol(req, res, next) {
  const anahtar =
    req.headers["x-admin-key"] ||
    req.query.adminKey ||
    (req.body && req.body.adminKey);
  if (!anahtar || String(anahtar) !== String(ADMIN_KEY)) {
    return res.status(401).json({ ok: false, hata: "Gecersiz admin anahtari" });
  }
  next();
}

function oyunculariBicimlendir(kullanicilarObj) {
  const liste = [];
  const ipHaritasi = {};

  for (const [kullaniciAdi, u] of Object.entries(kullanicilarObj || {})) {
    const k = u && typeof u === "object" ? u : {};
    const durum = k.durum && typeof k.durum === "object" ? k.durum : {};

    const altin = Number(durum.altin ?? k.altin ?? 0);
    const vergiBorcu = Number(durum.VergiBorcu ?? durum.vergiBorcu ?? k.vergiBorcu ?? 0);
    const engelli = Boolean(k.engelli === true || k.engelli === "evet");
    const telefon = k.telefon || "-";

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

app.get("/api/admin/veriler", adminYetkiKontrol, async (req, res) => {
  try {
    const doc = await veriyiGetir();
    const { liste, cokluIp } = oyunculariBicimlendir(doc.kullanicilar);
    res.json({
      ok: true,
      oyuncular: liste,
      cokluIp,
      islemLoglari: doc.islemLoglari || []
    });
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

    logEkle(doc, `${kullaniciAdi} altin guncellendi (${fark >= 0 ? "+" : ""}${fark} -> ${yeniAltin})`);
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