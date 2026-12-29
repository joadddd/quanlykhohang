import { describe, expect, it } from 'vitest';
import { sha256Bytes, sha256BytesPureJs } from './sha256';
import {
  buildProductIdentity,
  computeMaHashSp,
  getProductKey,
  normalizeDacTrung,
  normalizeMaLoai,
  normalizeTenSp,
  normalizeTuKhoaGoc,
  previewMaSp,
} from './skuEngine';

describe('skuEngine (Cách 2: tách ma_loai khỏi ma_sp & khóa nhận diện)', () => {
  it('chuẩn hóa ma_loai: in hoa, bỏ dấu tiếng Việt (Đ/đ -> D), rỗng trả về chuỗi rỗng không lỗi', () => {
    expect(normalizeMaLoai('')).toBe('');
    expect(normalizeMaLoai('   ')).toBe('');
    expect(normalizeMaLoai(null)).toBe('');
    expect(normalizeMaLoai(undefined)).toBe('');
    expect(normalizeMaLoai('Áo')).toBe('AO');
    expect(normalizeMaLoai('Nước ngọt')).toBe('NUOCNGOT');
    expect(normalizeMaLoai('Đồ điện - 01!')).toBe('DODIEN01');
    expect(normalizeMaLoai('  đầm nữ @2026  ')).toBe('DAMNU2026');
  });

  it('chuẩn hóa ten_sp: bỏ dấu, giữ dấu gạch nối nội bộ (T-Shirt, Coca-Cola, 38-39)', () => {
    expect(normalizeTenSp('  Áo T-Shirt   Đen  ')).toBe('AO T-SHIRT DEN');
    expect(normalizeTenSp('Nước ngọt Coca-Cola 330ml!')).toBe('NUOC NGOT COCA-COLA 330ML');
    expect(normalizeTenSp('Giày thể thao size 38-39')).toBe('GIAY THE THAO SIZE 38-39');
    expect(normalizeTenSp('Đèn LED - Loại 1')).toBe('DEN LED LOAI 1');
    expect(() => normalizeTenSp('   ')).toThrow();
    expect(() => normalizeTenSp('!!!---')).toThrow();
  });

  it('chuẩn hóa dac_trung: trống -> STD, đảo thứ tự thuộc tính ra cùng kết quả, giữ T-Shirt / Coca-Cola / 38-39', () => {
    expect(normalizeDacTrung('')).toBe('STD');
    expect(normalizeDacTrung('   ')).toBe('STD');
    expect(normalizeDacTrung(null)).toBe('STD');
    expect(normalizeDacTrung(undefined)).toBe('STD');

    const a = normalizeDacTrung('Size L, Màu đen');
    const b = normalizeDacTrung('Màu đen - size L');
    const c = normalizeDacTrung('Màu đen; Size L');
    expect(a).toBe('MAU DEN|SIZE L');
    expect(b).toBe('MAU DEN|SIZE L');
    expect(c).toBe('MAU DEN|SIZE L');

    expect(normalizeDacTrung('Size 38-39, T-Shirt - Coca-Cola')).toBe(
      'COCA-COLA|SIZE 38-39|T-SHIRT'
    );
  });

  it('chuẩn hóa tu_khoa_goc nhất quán hoàn toàn với ten_sp_chuan', () => {
    const raw = '  Áo T-Shirt   Đỏ (Loại 1)! ';
    expect(normalizeTuKhoaGoc(raw)).toBe(normalizeTenSp(raw));
    expect(normalizeTuKhoaGoc(raw)).toBe('AO T-SHIRT DO LOAI 1');
  });

  it('getProductKey tạo khóa bộ 3 thống nhất (ma_hash_sp, ten_sp_chuan, dac_trung_chuan)', () => {
    expect(getProductKey('ab12cd34', 'COCA-COLA', 'STD')).toBe('AB12CD34::COCA-COLA::STD');
    expect(getProductKey('AB12CD34', 'COCA-COLA', '')).toBe('AB12CD34::COCA-COLA::STD');
  });

  it('Coca-Cola có ma_loai và không có ma_loai ra cùng ma_hash_sp, product_key và preview_ma_sp', async () => {
    const withCategory = await buildProductIdentity({
      maLoai: 'Nước',
      tenSp: 'Coca-Cola',
      dacTrung: '',
      ngayNhap: '2026-12-30',
    });
    const withoutCategory = await buildProductIdentity({
      tenSp: 'Coca-Cola',
      dacTrung: '   ',
      ngayNhap: '2026-12-30',
    });

    expect(withCategory.ma_loai).toBe('NUOC');
    expect(withoutCategory.ma_loai).toBe('CHUNG');
    expect(withCategory.ma_hash_sp).toBe(withoutCategory.ma_hash_sp);
    expect(withCategory.product_key).toBe(withoutCategory.product_key);
    expect(withCategory.preview_ma_sp).toBe(`261230-${withCategory.ma_hash_sp}`);
    expect(withCategory.preview_ma_sp).toBe(withoutCategory.preview_ma_sp);
  });

  it('Coca-Cola vs Pepsi cùng đặc trưng trống (STD) cho 2 ma_hash_sp và preview_ma_sp khác nhau', async () => {
    const coca = await buildProductIdentity({
      maLoai: 'NUOC',
      tenSp: 'Coca-Cola',
      dacTrung: '',
      ngayNhap: '2026-12-30',
    });
    const pepsi = await buildProductIdentity({
      maLoai: 'NUOC',
      tenSp: 'Pepsi',
      dacTrung: '   ',
      ngayNhap: '2026-12-30',
    });

    expect(coca.dac_trung_chuan).toBe('STD');
    expect(pepsi.dac_trung_chuan).toBe('STD');
    expect(coca.ma_hash_sp).toMatch(/^[0-9A-F]{8}$/);
    expect(pepsi.ma_hash_sp).toMatch(/^[0-9A-F]{8}$/);
    expect(coca.ma_hash_sp).not.toBe(pepsi.ma_hash_sp);
    expect(coca.preview_ma_sp).toBe(`261230-${coca.ma_hash_sp}`);
    expect(pepsi.preview_ma_sp).toBe(`261230-${pepsi.ma_hash_sp}`);
  });

  it('đảo thứ tự thuộc tính trong đặc trưng cho cùng ma_hash_sp và previewMaSp', async () => {
    const id1 = await buildProductIdentity({
      maLoai: 'Áo',
      tenSp: 'Áo T-Shirt Cotton',
      dacTrung: 'Size L, Màu đen',
      ngayNhap: '2026-12-30',
    });
    const id2 = await buildProductIdentity({
      maLoai: 'THOITRANG',
      tenSp: 'ao t-shirt cotton',
      dacTrung: 'Màu đen - size L',
      ngayNhap: '2026-12-30',
    });

    expect(id1.ten_sp_chuan).toBe(id2.ten_sp_chuan);
    expect(id1.dac_trung_chuan).toBe('MAU DEN|SIZE L');
    expect(id2.dac_trung_chuan).toBe('MAU DEN|SIZE L');
    expect(id1.ma_hash_sp).toBe(id2.ma_hash_sp);
    expect(id1.product_key).toBe(id2.product_key);
    expect(id1.preview_ma_sp).toBe(id2.preview_ma_sp);
  });

  it('fallback SHA-256 thuần JS khớp 100% với Web Crypto API', async () => {
    const sample = new TextEncoder().encode('COCA-COLA::STD');
    const webCryptoDigest = await sha256Bytes(sample);
    const pureJsDigest = sha256BytesPureJs(sample);
    expect(pureJsDigest).toBe(webCryptoDigest);

    const hash8 = await computeMaHashSp('COCA-COLA', 'STD');
    expect(hash8).toBe(pureJsDigest.slice(0, 8).toUpperCase());
  });

  it('previewMaSp định dạng đúng YYMMDD-{MA_HASH_SP} (không còn ma_loai)', () => {
    expect(previewMaSp('2026-06-05', 'ab12cd34')).toBe('260605-AB12CD34');
    expect(() => previewMaSp('05/06/2026', 'AB12CD34')).toThrow();
    expect(() => previewMaSp('2026-06-05', 'INVALID')).toThrow();
  });
});
