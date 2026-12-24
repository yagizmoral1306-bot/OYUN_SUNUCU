const express = require("express");
const mongoose = require("mongoose");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 10000;
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || "";
const ADMIN_KEY = process.env.ADMIN_KEY || "admin123";

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

const YEREL_VERI_YOLU = path.join(__dirname, "veritabani.json");

function yerelVeriOku() {
  try {
    if (fs.existsSync(YEREL_VERI_YOLU)) {
      const ham = JSON.parse(fs.readFileSync(YEREL_VERI_YOLU, "utf8"));
      return {
        kullanicilar: ham.kullanicilar && typeof ham.kullanicilar === "object" ? ham.kullanicilar : {},
        islemLoglari: Array.isArray(ham.islemLoglari) ? ham.islemLoglari : []
      };
    }
  } catch (err) {
    console.error("Yerel veri okuma hatasi:", err.message);
  }
  return { kullanicilar: {}, islemLoglari: [] };
}

function yerelVeriYaz(veri) {
  try {
    fs.writeFileSync(YEREL_VERI_YOLU, JSON.stringify(veri, null, 2), "utf8");
  } catch (err) {
    console.error("Yerel veri yazma hatasi:", err.message);
  }
}

const OyunDurumSchema = new mongoose.Schema(
  {
    anahtar: { type: String, unique: true, default: "genel_durum" },
    kullanicilar: { type: mongoose.Schema.Types.Mixed, default: {} },
    islemLoglari: { type: [mongoose.Schema.Types.Mixed], default: [] }
  },
  { timestamps: true }
);

const OyunDurumModel = mongoose.models.OyunDurum || mongoose.model("OyunDurum", OyunDurumSchema);

let mongoAktif = false;

async function veritabaniBaglan() {
  if (!MONGO_URI) {
    console.warn("MONGO_URI tanimli degil; yerel JSON yedegi kullaniliyor.");
    return;
  }
  try {
    await mongoose.connect(MONGO_URI);
    mongoAktif = true;
    console.log("MongoDB Atlas baglantisi basarili.");
  } catch (err) {
    mongoAktif = false;
    console.error("MongoDB baglanti hatasi:", err.message);
  }
}

async function durumGetir() {
  if (mongoAktif) {
    let kayit = await OyunDurumModel.findOne({ anahtar: "genel_durum" });
    if (!kayit) {
      const baslangic = yerelVeriOku();
      kayit = await OyunDurumModel.create({
        anahtar: "genel_durum",
        kullanicilar: baslangic.kullanicilar,
        islemLoglari: baslangic.islemLoglari
      });
    }
    return {
      kullanicilar: kayit.kullanicilar && typeof kayit.kullanicilar === "object" ? kayit.kullanicilar : {},
      islemLoglari: Array.isArray(kayit.islemLoglari) ? kayit.islemLoglari : []
    };
  }
  return yerelVeriOku();
}

async function durumKaydet(veri) {
  const temizVeri = {
    kullanicilar: veri.kullanicilar && typeof veri.kullanicilar === "object" ? veri.kullanicilar : {},
    islemLoglari: Array.isArray(veri.islemLoglari) ? veri.islemLoglari.slice(0, 200) : []
  };

  yerelVeriYaz(temizVeri);

  if (mongoAktif) {
    await OyunDurumModel.findOneAndUpdate(
      { anahtar: "genel_durum" },
      { $set: temizVeri },
      { upsert: true, new: true }
    );
  }
}

function istemciIpAl(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.length > 0) {
    return xff.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "bilinmiyor";
}

function adminYetkiKontrol(req, res, next) {
  const gelenAnahtar = String(req.headers["x-admin-key"] || "").trim();
  if (!gelenAnahtar || gelenAnahtar !== String(ADMIN_KEY).trim()) {
    return res.status(401).json({ hata: "Geçersiz admin anahtarı." });
  }
  next();
}

app.get("/", (req, res) => {
  const indexYolu = path.join(__dirname, "index.html");
  if (fs.existsSync(indexYolu)) {
    return res.sendFile(indexYolu);
  }
  return res.status(200).send("Sunucu aktif.");
});

app.get("/panel-yagiz", (req, res) => {
  res.set({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "Pragma": "no-cache",
    "Expires": "0"
  });
  return res.sendFile(path.join(__dirname, "admin.html"));
});

app.post("/api/durum/kaydet", async (req, res) => {
  try {
    const { kullaniciAdi, durum, telefon } = req.body || {};
    if (!kullaniciAdi) {
      return res.status(400).json({ hata: "Kullanıcı adı gerekli." });
    }

    const ip = istemciIpAl(req);
    const mevcut = await durumGetir();
    const oncekiKullanici = mevcut.kullanicilar[kullaniciAdi] || {};

    if (oncekiKullanici.engelli) {
      return res.status(403).json({ hata: "Bu hesap yönetici tarafından engellenmiş." });
    }

    const ipSet = new Set(Array.isArray(oncekiKullanici.ipListesi) ? oncekiKullanici.ipListesi : []);
    if (ip) ipSet.add(ip);

    mevcut.kullanicilar[kullaniciAdi] = {
      ...oncekiKullanici,
      telefon: telefon !== undefined ? telefon : oncekiKullanici.telefon || "",
      ipListesi: Array.from(ipSet),
      durum: {
        ...(oncekiKullanici.durum || {}),
        ...(durum && typeof durum === "object" ? durum : {})
      },
      sonGuncelleme: new Date().toISOString()
    };

    mevcut.islemLoglari.unshift({
      kullanici: kullaniciAdi,
      ip,
      aksiyon: "Oyun durumu güncellendi",
      tarih: new Date().toISOString()
    });

    await durumKaydet(mevcut);
    return res.json({ basarili: true, kullanici: mevcut.kullanicilar[kullaniciAdi] });
  } catch (err) {
    console.error("Durum kaydetme hatasi:", err);
    return res.status(500).json({ hata: "Durum kaydedilemedi." });
  }
});

app.get("/api/admin/ozet", adminYetkiKontrol, async (req, res) => {
  try {
    const veri = await durumGetir();
    return res.json({
      kullanicilar: veri.kullanicilar,
      islemLoglari: veri.islemLoglari
    });
  } catch (err) {
    console.error("Admin ozet hatasi:", err);
    return res.status(500).json({ hata: "Admin özet verileri alınamadı." });
  }
});

app.post("/api/admin/mudahale", adminYetkiKontrol, async (req, res) => {
  try {
    const { hedefKullanici, islem, altınFark, miktar, vergiBorcuSil, engelli } = req.body || {};
    if (!hedefKullanici) {
      return res.status(400).json({ hata: "Hedef oyuncu seçilmedi." });
    }

    const veri = await durumGetir();
    if (!veri.kullanicilar[hedefKullanici]) {
      veri.kullanicilar[hedefKullanici] = {
        telefon: "",
        ipListesi: [],
        engelli: false,
        durum: { altın: 0, vergiBorcu: 0 }
      };
    }

    const oyuncu = veri.kullanicilar[hedefKullanici];
    oyuncu.durum = oyuncu.durum && typeof oyuncu.durum === "object" ? oyuncu.durum : {};
    oyuncu.durum.altin = Number(oyuncu.durum.altin ?? 0);
    oyuncu.durum.vergiBorcu = Number(oyuncu.durum.vergiBorcu ?? 0);

    let aksiyonMesaji = "Müdahale uygulandı.";

    if (islem === "altin_guncelle") {
      const fark = Number(altinFark ?? miktar ?? 0);
      if (!Number.isFinite(fark) || fark === 0) {
        return res.status(400).json({ hata: "Geçersiz altın miktarı." });
      }
      oyuncu.durum.altin = Math.max(0, oyuncu.durum.altin + fark);
      aksiyonMesaji = `${hedefKullanici} için altın güncellendi (${fark >= 0 ? "+" : ""}${fark}).`;
    } else if (islem === "vergi_sil" || vergiBorcuSil) {
      oyuncu.durum.vergiBorcu = 0;
      aksiyonMesaji = `${hedefKullanici} oyuncusunun vergi borcu silindi.`;
    } else if (islem === "engelle" || engelli === true) {
      oyuncu.engelli = true;
      aksiyonMesaji = `${hedefKullanici} oyuncusu engellendi.`;
    } else if (islem === "engel_kaldir" || engelli === false) {
      oyuncu.engelli = false;
      aksiyonMesaji = `${hedefKullanici} oyuncusunun engeli kaldırıldı.`;
    } else {
      return res.status(400).json({ hata: "Bilinmeyen müdahale işlemi." });
    }

    veri.kullanicilar[hedefKullanici] = oyuncu;
    veri.islemLoglari.unshift({
      kullanici: hedefKullanici,
      ip: istemciIpAl(req),
      aksiyon: `ADMIN: ${aksiyonMesaji}`,
      tarih: new Date().toISOString()
    });

    await durumKaydet(veri);
    return res.json({ basarili: true, mesaj: aksiyonMesaji });
  } catch (err) {
    console.error("Admin mudahale hatasi:", err);
    return res.status(500).json({ hata: "Müdahale uygulanamadı." });
  }
});

veritabaniBaglan().finally(() => {
  app.listen(PORT, () => {
    console.log(`Sunucu ${PORT} portunda calisiyor.`);
  });
});