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