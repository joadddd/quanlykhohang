-- ============================================================================
-- REFACTOR CÁCH 2: TÁCH HOÀN TOÀN ma_loai KHỎI ma_sp VÀ KHÓA NHẬN DIỆN / FIFO
-- Khóa nhận diện sản phẩm thống nhất: (user_id, ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
-- Định dạng ma_sp mới: YYMMDD-{MA_HASH_SP} hoặc YYMMDD-{MA_HASH_SP}-01, -02...
-- Bổ sung kiểm tra ngay_nhap <= ngày bán khi bán hàng & 2 RPC đồng bộ sản phẩm
-- ============================================================================

-- 1. Chuẩn hóa hàm phụ trợ normalize_ma_loai (không dùng unaccent, rỗng -> 'CHUNG')
CREATE OR REPLACE FUNCTION public.normalize_ma_loai(p_input TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE(
    NULLIF(
      regexp_replace(upper(trim(coalesce(p_input, ''))), '[^A-Z0-9]', '', 'g'),
      ''
    ),
    'CHUNG'
  );
$$;

-- Trigger loai_san_pham: vẫn chặn mã rỗng khi tạo danh mục trực tiếp, chuẩn hóa chỉ giữ A-Z0-9
CREATE OR REPLACE FUNCTION public.trg_fn_loai_san_pham_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_clean TEXT;
BEGIN
  v_clean := regexp_replace(upper(trim(coalesce(NEW.ma_loai, ''))), '[^A-Z0-9]', '', 'g');
  IF v_clean = '' THEN
    RAISE EXCEPTION 'Mã loại sản phẩm (ma_loai) không hợp lệ.';
  END IF;
  NEW.ma_loai := v_clean;
  NEW.ten_loai := btrim(coalesce(NEW.ten_loai, ''));
  IF NEW.ten_loai = '' THEN
    RAISE EXCEPTION 'Tên loại sản phẩm (ten_loai) không được để trống.';
  END IF;
  RETURN NEW;
END;
$$;

-- 2. Cập nhật DEFAULT và Index cho chi_tiet_san_pham & anh_xa_ten_hang
ALTER TABLE public.chi_tiet_san_pham
  ALTER COLUMN ma_loai SET DEFAULT 'CHUNG';

DROP INDEX IF EXISTS public.idx_chi_tiet_san_pham_fifo;

CREATE INDEX idx_chi_tiet_san_pham_fifo
  ON public.chi_tiet_san_pham (user_id, ma_hash_sp, ten_sp_chuan, dac_trung_chuan, ngay_nhap, ma_sp);

CREATE INDEX IF NOT EXISTS idx_chi_tiet_san_pham_loai
  ON public.chi_tiet_san_pham (user_id, ma_loai);

ALTER TABLE public.anh_xa_ten_hang
  ALTER COLUMN ma_loai SET DEFAULT 'CHUNG';

CREATE INDEX IF NOT EXISTS idx_anh_xa_ten_hang_product
  ON public.anh_xa_ten_hang (user_id, ma_hash_sp, ten_sp_chuan, dac_trung_chuan);

-- ============================================================================
-- 3. CẬP NHẬT RPC: process_import_invoice
-- ============================================================================
CREATE OR REPLACE FUNCTION public.process_import_invoice(
  p_ngay_giao_dich TIMESTAMPTZ,
  p_ten_file_goc TEXT,
  p_file_hash TEXT,
  p_ghi_chu TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_ngay_gd TIMESTAMPTZ;
  v_default_ngay_nhap DATE;
  v_date_prefix TEXT;
  v_seq_val BIGINT;
  v_ma_don_hang TEXT;

  v_elem JSONB;
  v_ord INTEGER;
  v_ma_loai TEXT;
  v_ten_loai TEXT;
  v_ten_sp TEXT;
  v_ten_sp_chuan TEXT;
  v_dac_trung TEXT;
  v_dac_trung_chuan TEXT;
  v_ma_hash_sp TEXT;
  v_ngay_nhap_str TEXT;
  v_ngay_nhap DATE;
  v_so_luong_str TEXT;
  v_so_luong INTEGER;
  v_gia_nhap_str TEXT;
  v_gia_nhap NUMERIC(15,2);

  v_existing_ma_loai TEXT;
  v_existing_muc_canh_bao INTEGER;
  v_effective_ma_loai TEXT;
  v_effective_muc_canh_bao INTEGER;

  v_base_ma_sp TEXT;
  v_target_ma_sp TEXT;
  v_suffix_num INTEGER;
  v_candidate_ma_sp TEXT;
  v_thanh_tien NUMERIC(15,2);
  v_tong_tien NUMERIC(15,2) := 0;
  v_so_dong INTEGER := 0;
  r_item RECORD;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Vui lòng đăng nhập trước khi thực hiện.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text));

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Danh sách sản phẩm nhập (p_items) phải là mảng khác rỗng.';
  END IF;

  v_ngay_gd := COALESCE(p_ngay_giao_dich, now());
  v_default_ngay_nhap := (v_ngay_gd AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

  CREATE TEMP TABLE IF NOT EXISTS _import_valid_items (
    ord INTEGER PRIMARY KEY,
    ma_loai TEXT NOT NULL,
    ten_loai TEXT NOT NULL,
    ten_sp TEXT NOT NULL,
    ten_sp_chuan TEXT NOT NULL,
    dac_trung TEXT NOT NULL,
    dac_trung_chuan TEXT NOT NULL,
    ma_hash_sp TEXT NOT NULL,
    ngay_nhap DATE NOT NULL,
    so_luong INTEGER NOT NULL,
    gia_nhap NUMERIC(15,2) NOT NULL
  ) ON COMMIT DELETE ROWS;
  DELETE FROM _import_valid_items;

  -- BƯỚC 1: Kiểm tra hợp lệ 100% toàn bộ các dòng TRƯỚC KHI ghi vào DB
  FOR v_elem, v_ord IN
    SELECT elem, ord::integer FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
  LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % không phải đối tượng JSON hợp lệ.', v_ord;
    END IF;

    -- ma_loai là tùy chọn: NULL/rỗng/khoảng trắng -> 'CHUNG'
    v_ma_loai := public.normalize_ma_loai(v_elem->>'ma_loai');
    v_ten_loai := CASE
      WHEN v_ma_loai = 'CHUNG' THEN 'Chưa phân loại'
      ELSE COALESCE(NULLIF(btrim(COALESCE(v_elem->>'ten_loai', '')), ''), v_ma_loai)
    END;

    v_ten_sp := btrim(COALESCE(v_elem->>'ten_sp', ''));
    IF v_ten_sp = '' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % thiếu tên sản phẩm (ten_sp).', v_ord;
    END IF;

    v_ten_sp_chuan := btrim(COALESCE(v_elem->>'ten_sp_chuan', ''));
    IF v_ten_sp_chuan = '' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % thiếu tên sản phẩm chuẩn hóa (ten_sp_chuan).', v_ord;
    END IF;

    v_dac_trung := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'dac_trung', '')), ''), 'STD');
    v_dac_trung_chuan := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'dac_trung_chuan', '')), ''), 'STD');

    v_ma_hash_sp := upper(btrim(COALESCE(v_elem->>'ma_hash_sp', '')));
    IF v_ma_hash_sp !~ '^[A-F0-9]{8}$' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có ma_hash_sp (%) không đúng 8 ký tự [A-F0-9].', v_ord, v_ma_hash_sp;
    END IF;

    v_ngay_nhap_str := NULLIF(btrim(COALESCE(v_elem->>'ngay_nhap', '')), '');
    IF v_ngay_nhap_str IS NULL THEN
      v_ngay_nhap := v_default_ngay_nhap;
    ELSE
      BEGIN
        v_ngay_nhap := v_ngay_nhap_str::date;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có ngày nhập (%) không đúng định dạng YYYY-MM-DD.', v_ord, v_ngay_nhap_str;
      END;
    END IF;

    v_so_luong_str := btrim(COALESCE(v_elem->>'so_luong', ''));
    IF v_so_luong_str !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có số lượng (%) không phải số nguyên dương.', v_ord, v_so_luong_str;
    END IF;
    v_so_luong := v_so_luong_str::integer;
    IF v_so_luong <= 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có số lượng phải lớn hơn 0.', v_ord;
    END IF;

    v_gia_nhap_str := btrim(COALESCE(v_elem->>'gia_nhap', ''));
    IF v_gia_nhap_str !~ '^[0-9]+(\.[0-9]+)?$' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có giá nhập (%) không hợp lệ.', v_ord, v_gia_nhap_str;
    END IF;
    v_gia_nhap := ROUND(v_gia_nhap_str::numeric, 2);
    IF v_gia_nhap < 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có giá nhập âm.', v_ord;
    END IF;

    INSERT INTO _import_valid_items (
      ord, ma_loai, ten_loai, ten_sp, ten_sp_chuan,
      dac_trung, dac_trung_chuan, ma_hash_sp, ngay_nhap, so_luong, gia_nhap
    ) VALUES (
      v_ord, v_ma_loai, v_ten_loai, v_ten_sp, v_ten_sp_chuan,
      v_dac_trung, v_dac_trung_chuan, v_ma_hash_sp, v_ngay_nhap, v_so_luong, v_gia_nhap
    );
  END LOOP;

  -- BƯỚC 2: Sinh 1 mã đơn hàng NHAP-YYYYMMDD-XXXXXX theo múi giờ Asia/Ho_Chi_Minh
  v_date_prefix := 'NHAP-' || to_char(v_ngay_gd AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYYMMDD') || '-';
  LOOP
    v_seq_val := nextval('public.don_hang_seq');
    v_ma_don_hang := v_date_prefix || upper(lpad(to_hex(((v_seq_val - 1) % 16777215) + 1), 6, '0'));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.don_hang
      WHERE user_id = v_user_id AND ma_don_hang = v_ma_don_hang
    );
  END LOOP;

  INSERT INTO public.don_hang (
    user_id, ma_don_hang, loai_don, ngay_giao_dich,
    ten_file_goc, file_hash, tong_tien, ghi_chu, trang_thai
  ) VALUES (
    v_user_id, v_ma_don_hang, 'NHAP', v_ngay_gd,
    p_ten_file_goc, p_file_hash, 0, p_ghi_chu, 'HOAN_THANH'
  );

  -- BƯỚC 3: Duyệt tuần tự từng dòng nhập hàng
  FOR r_item IN SELECT * FROM _import_valid_items ORDER BY ord ASC
  LOOP
    -- Khóa các lô hiện có của cùng sản phẩm theo (user_id, ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
    PERFORM 1
    FROM public.chi_tiet_san_pham ct
    WHERE ct.user_id = v_user_id
      AND ct.ma_hash_sp = r_item.ma_hash_sp
      AND ct.ten_sp_chuan = r_item.ten_sp_chuan
      AND ct.dac_trung_chuan = r_item.dac_trung_chuan
    ORDER BY ct.ma_sp ASC
    FOR UPDATE;

    v_existing_ma_loai := NULL;
    v_existing_muc_canh_bao := NULL;

    SELECT ct.ma_loai, ct.muc_canh_bao
    INTO v_existing_ma_loai, v_existing_muc_canh_bao
    FROM public.chi_tiet_san_pham ct
    WHERE ct.user_id = v_user_id
      AND ct.ma_hash_sp = r_item.ma_hash_sp
      AND ct.ten_sp_chuan = r_item.ten_sp_chuan
      AND ct.dac_trung_chuan = r_item.dac_trung_chuan
    ORDER BY ct.updated_at DESC, ct.ngay_nhap DESC, ct.ma_sp DESC
    LIMIT 1;

    IF NOT FOUND THEN
      -- Sản phẩm mới hoàn toàn
      v_effective_ma_loai := r_item.ma_loai;
      v_effective_muc_canh_bao := 5;

      INSERT INTO public.loai_san_pham (user_id, ma_loai, ten_loai)
      VALUES (
        v_user_id,
        v_effective_ma_loai,
        CASE WHEN v_effective_ma_loai = 'CHUNG' THEN 'Chưa phân loại' ELSE r_item.ten_loai END
      )
      ON CONFLICT (user_id, ma_loai) DO NOTHING;
    ELSE
      -- Sản phẩm đã tồn tại (trong DB hoặc từ dòng trước cùng file)
      v_effective_muc_canh_bao := COALESCE(v_existing_muc_canh_bao, 5);

      IF r_item.ma_loai = 'CHUNG' THEN
        v_effective_ma_loai := v_existing_ma_loai;
      ELSIF v_existing_ma_loai = 'CHUNG' AND r_item.ma_loai <> 'CHUNG' THEN
        v_effective_ma_loai := r_item.ma_loai;

        INSERT INTO public.loai_san_pham (user_id, ma_loai, ten_loai)
        VALUES (v_user_id, v_effective_ma_loai, r_item.ten_loai)
        ON CONFLICT (user_id, ma_loai) DO NOTHING;

        -- Đồng bộ ma_loai mới cho toàn bộ lô chi_tiet_san_pham & anh_xa_ten_hang của sản phẩm này
        UPDATE public.chi_tiet_san_pham
        SET ma_loai = v_effective_ma_loai,
            updated_at = now()
        WHERE user_id = v_user_id
          AND ma_hash_sp = r_item.ma_hash_sp
          AND ten_sp_chuan = r_item.ten_sp_chuan
          AND dac_trung_chuan = r_item.dac_trung_chuan;

        UPDATE public.anh_xa_ten_hang
        SET ma_loai = v_effective_ma_loai
        WHERE user_id = v_user_id
          AND ma_hash_sp = r_item.ma_hash_sp
          AND ten_sp_chuan = r_item.ten_sp_chuan
          AND dac_trung_chuan = r_item.dac_trung_chuan;
      ELSE
        -- Cả hiện có lẫn incoming đều là nhãn cụ thể -> giữ nguyên ma_loai hiện có
        v_effective_ma_loai := v_existing_ma_loai;
      END IF;
    END IF;

    -- Định dạng ma_sp mới: YYMMDD-{MA_HASH_SP} (không còn ma_loai)
    v_base_ma_sp := to_char(r_item.ngay_nhap, 'YYMMDD') || '-' || r_item.ma_hash_sp;

    -- Khóa các lô hiện có thuộc v_base_ma_sp hoặc v_base_ma_sp-XX theo ORDER BY ma_sp ASC
    PERFORM 1
    FROM public.chi_tiet_san_pham ct
    WHERE ct.user_id = v_user_id
      AND (ct.ma_sp = v_base_ma_sp OR ct.ma_sp ~ ('^' || v_base_ma_sp || '-[0-9]{2,}$'))
    ORDER BY ct.ma_sp ASC
    FOR UPDATE;

    -- Tìm lô khớp đồng thời gia_nhap, ten_sp_chuan, dac_trung_chuan
    v_target_ma_sp := NULL;
    SELECT ct.ma_sp
    INTO v_target_ma_sp
    FROM public.chi_tiet_san_pham ct
    WHERE ct.user_id = v_user_id
      AND (ct.ma_sp = v_base_ma_sp OR ct.ma_sp ~ ('^' || v_base_ma_sp || '-[0-9]{2,}$'))
      AND ct.gia_nhap = r_item.gia_nhap
      AND ct.ten_sp_chuan = r_item.ten_sp_chuan
      AND ct.dac_trung_chuan = r_item.dac_trung_chuan
    ORDER BY ct.ma_sp ASC
    LIMIT 1;

    IF v_target_ma_sp IS NOT NULL THEN
      UPDATE public.chi_tiet_san_pham
      SET so_luong_ton = so_luong_ton + r_item.so_luong,
          updated_at = now()
      WHERE user_id = v_user_id
        AND ma_sp = v_target_ma_sp;
    ELSE
      IF NOT EXISTS (
        SELECT 1 FROM public.chi_tiet_san_pham
        WHERE user_id = v_user_id AND ma_sp = v_base_ma_sp
      ) THEN
        v_target_ma_sp := v_base_ma_sp;
      ELSE
        v_suffix_num := 1;
        LOOP
          v_candidate_ma_sp := v_base_ma_sp || '-' ||
            CASE
              WHEN v_suffix_num < 100 THEN lpad(v_suffix_num::text, 2, '0')
              ELSE v_suffix_num::text
            END;
          EXIT WHEN NOT EXISTS (
            SELECT 1 FROM public.chi_tiet_san_pham
            WHERE user_id = v_user_id AND ma_sp = v_candidate_ma_sp
          );
          v_suffix_num := v_suffix_num + 1;
        END LOOP;
        v_target_ma_sp := v_candidate_ma_sp;
      END IF;

      INSERT INTO public.chi_tiet_san_pham (
        user_id, ma_sp, ma_loai, ma_hash_sp,
        ten_sp, ten_sp_chuan, dac_trung, dac_trung_chuan,
        ngay_nhap, so_luong_ton, gia_nhap, muc_canh_bao, updated_at
      ) VALUES (
        v_user_id, v_target_ma_sp, v_effective_ma_loai, r_item.ma_hash_sp,
        r_item.ten_sp, r_item.ten_sp_chuan, r_item.dac_trung, r_item.dac_trung_chuan,
        r_item.ngay_nhap, r_item.so_luong, r_item.gia_nhap, v_effective_muc_canh_bao, now()
      );
    END IF;

    v_thanh_tien := ROUND(r_item.so_luong * r_item.gia_nhap, 2);

    INSERT INTO public.chi_tiet_don_hang (
      user_id, ma_don_hang, ma_sp, so_luong, don_gia, gia_von, thanh_tien
    ) VALUES (
      v_user_id, v_ma_don_hang, v_target_ma_sp,
      r_item.so_luong, r_item.gia_nhap, r_item.gia_nhap, v_thanh_tien
    );

    v_tong_tien := v_tong_tien + v_thanh_tien;
    v_so_dong := v_so_dong + 1;
  END LOOP;

  UPDATE public.don_hang
  SET tong_tien = v_tong_tien
  WHERE user_id = v_user_id AND ma_don_hang = v_ma_don_hang;

  RETURN jsonb_build_object(
    'success', true,
    'ma_don_hang', v_ma_don_hang,
    'tong_tien', v_tong_tien,
    'so_dong', v_so_dong
  );
END;
$$;

-- ============================================================================
-- 4. CẬP NHẬT RPC: process_sales_invoice
--    - Không lọc theo ma_loai
--    - FIFO theo đủ bộ 3 (user_id, ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
--    - Chặn bán lô có ngay_nhap > ngày bán (v_ngay_ban)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.process_sales_invoice(
  p_ngay_giao_dich TIMESTAMPTZ,
  p_ten_file_goc TEXT,
  p_file_hash TEXT,
  p_ghi_chu TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_ngay_gd TIMESTAMPTZ;
  v_default_ngay_ban DATE;
  v_elem JSONB;
  v_ord INTEGER;
  v_row_index_str TEXT;
  v_row_index INTEGER;
  v_ma_sp TEXT;
  v_ma_hash_sp TEXT;
  v_ten_sp TEXT;
  v_ten_sp_chuan TEXT;
  v_dac_trung TEXT;
  v_dac_trung_chuan TEXT;
  v_ngay_ban_str TEXT;
  v_ngay_ban DATE;
  v_so_luong_str TEXT;
  v_so_luong INTEGER;
  v_don_gia_str TEXT;
  v_don_gia NUMERIC(15,2);

  r_item RECORD;
  r_batch RECORD;
  v_ton_nhap INTEGER;
  v_gia_nhap NUMERIC(15,2);
  v_batch_ngay_nhap DATE;
  v_ton_hop_le INTEGER;
  v_ton_tong INTEGER;
  v_con_can INTEGER;
  v_lay INTEGER;
  v_ly_do TEXT;
  v_alloc_seq INTEGER := 0;
  v_err_seq INTEGER := 0;

  v_errors JSONB;
  v_date_prefix TEXT;
  v_seq_val BIGINT;
  v_ma_don_hang TEXT;
  v_tong_tien NUMERIC(15,2) := 0;
  v_so_dong INTEGER := 0;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Vui lòng đăng nhập trước khi thực hiện.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text));

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Danh sách sản phẩm bán (p_items) phải là mảng khác rỗng.';
  END IF;

  v_ngay_gd := COALESCE(p_ngay_giao_dich, now());
  v_default_ngay_ban := (v_ngay_gd AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

  CREATE TEMP TABLE IF NOT EXISTS _sales_input_items_v2 (
    ord INTEGER PRIMARY KEY,
    row_index INTEGER NOT NULL,
    ma_sp TEXT,
    ma_hash_sp TEXT,
    ten_sp TEXT NOT NULL,
    ten_sp_chuan TEXT,
    dac_trung TEXT NOT NULL,
    dac_trung_chuan TEXT,
    ngay_ban DATE NOT NULL,
    so_luong INTEGER NOT NULL,
    don_gia NUMERIC(15,2) NOT NULL
  ) ON COMMIT DELETE ROWS;
  DELETE FROM _sales_input_items_v2;

  CREATE TEMP TABLE IF NOT EXISTS _sales_draft_stock_v2 (
    ma_sp TEXT PRIMARY KEY,
    ma_hash_sp TEXT NOT NULL,
    ten_sp TEXT NOT NULL,
    ten_sp_chuan TEXT NOT NULL,
    dac_trung TEXT NOT NULL,
    dac_trung_chuan TEXT NOT NULL,
    ngay_nhap DATE NOT NULL,
    gia_nhap NUMERIC(15,2) NOT NULL,
    ton_nhap INTEGER NOT NULL
  ) ON COMMIT DELETE ROWS;
  DELETE FROM _sales_draft_stock_v2;

  CREATE TEMP TABLE IF NOT EXISTS _sales_draft_alloc_v2 (
    alloc_seq INTEGER PRIMARY KEY,
    item_ord INTEGER NOT NULL,
    ma_sp TEXT NOT NULL,
    so_luong INTEGER NOT NULL,
    don_gia NUMERIC(15,2) NOT NULL,
    gia_von NUMERIC(15,2) NOT NULL,
    thanh_tien NUMERIC(15,2) NOT NULL
  ) ON COMMIT DELETE ROWS;
  DELETE FROM _sales_draft_alloc_v2;

  CREATE TEMP TABLE IF NOT EXISTS _sales_draft_errors_v2 (
    err_seq INTEGER PRIMARY KEY,
    item_ord INTEGER NOT NULL,
    row_index INTEGER NOT NULL,
    ma_sp TEXT,
    ten_sp TEXT,
    dac_trung TEXT,
    can_ban INTEGER NOT NULL,
    ton_kha_dung INTEGER NOT NULL,
    ly_do TEXT NOT NULL
  ) ON COMMIT DELETE ROWS;
  DELETE FROM _sales_draft_errors_v2;

  -- BƯỚC 1: Kiểm tra cấu trúc đầu vào 100% trước khi thao tác
  FOR v_elem, v_ord IN
    SELECT elem, ord::integer FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
  LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % không phải đối tượng JSON hợp lệ.', v_ord;
    END IF;

    v_row_index_str := NULLIF(btrim(COALESCE(v_elem->>'row_index', '')), '');
    IF v_row_index_str IS NULL THEN
      v_row_index := v_ord;
    ELSIF v_row_index_str ~ '^-?[0-9]+$' THEN
      v_row_index := v_row_index_str::integer;
    ELSE
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có row_index (%) không hợp lệ.', v_ord, v_row_index_str;
    END IF;

    v_ma_sp := NULLIF(btrim(COALESCE(v_elem->>'ma_sp', '')), '');
    v_ma_hash_sp := NULLIF(upper(btrim(COALESCE(v_elem->>'ma_hash_sp', ''))), '');
    v_ten_sp := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'ten_sp', '')), ''), COALESCE(v_ma_sp, ''));
    v_ten_sp_chuan := NULLIF(btrim(COALESCE(v_elem->>'ten_sp_chuan', '')), '');
    v_dac_trung := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'dac_trung', '')), ''), 'STD');
    v_dac_trung_chuan := NULLIF(btrim(COALESCE(v_elem->>'dac_trung_chuan', '')), '');

    v_ngay_ban_str := NULLIF(btrim(COALESCE(v_elem->>'ngay_ban', '')), '');
    IF v_ngay_ban_str IS NULL THEN
      v_ngay_ban := v_default_ngay_ban;
    ELSE
      BEGIN
        v_ngay_ban := v_ngay_ban_str::date;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có ngày bán (%) không đúng định dạng YYYY-MM-DD.', v_row_index, v_ngay_ban_str;
      END;
    END IF;

    v_so_luong_str := btrim(COALESCE(v_elem->>'so_luong', ''));
    IF v_so_luong_str !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có số lượng (%) không phải số nguyên dương.', v_row_index, v_so_luong_str;
    END IF;
    v_so_luong := v_so_luong_str::integer;
    IF v_so_luong <= 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có số lượng phải lớn hơn 0.', v_row_index;
    END IF;

    v_don_gia_str := btrim(COALESCE(v_elem->>'don_gia', ''));
    IF v_don_gia_str !~ '^[0-9]+(\.[0-9]+)?$' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có đơn giá (%) không hợp lệ.', v_row_index, v_don_gia_str;
    END IF;
    v_don_gia := ROUND(v_don_gia_str::numeric, 2);
    IF v_don_gia < 0 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có đơn giá âm.', v_row_index;
    END IF;

    INSERT INTO _sales_input_items_v2 (
      ord, row_index, ma_sp, ma_hash_sp, ten_sp, ten_sp_chuan,
      dac_trung, dac_trung_chuan, ngay_ban, so_luong, don_gia
    ) VALUES (
      v_ord, v_row_index, v_ma_sp, v_ma_hash_sp, v_ten_sp, v_ten_sp_chuan,
      v_dac_trung, v_dac_trung_chuan, v_ngay_ban, v_so_luong, v_don_gia
    );
  END LOOP;

  -- BƯỚC 2: Khóa toàn bộ lô liên quan theo ORDER BY ma_sp ASC FOR UPDATE & nạp bảng tồn kho nháp
  INSERT INTO _sales_draft_stock_v2 (
    ma_sp, ma_hash_sp, ten_sp, ten_sp_chuan, dac_trung, dac_trung_chuan,
    ngay_nhap, gia_nhap, ton_nhap
  )
  SELECT
    ct.ma_sp, ct.ma_hash_sp, ct.ten_sp, ct.ten_sp_chuan, ct.dac_trung, ct.dac_trung_chuan,
    ct.ngay_nhap, ct.gia_nhap, ct.so_luong_ton
  FROM public.chi_tiet_san_pham ct
  WHERE ct.user_id = v_user_id
    AND (
      EXISTS (
        SELECT 1 FROM _sales_input_items_v2 i
        WHERE i.ma_sp IS NOT NULL AND i.ma_sp = ct.ma_sp
      )
      OR EXISTS (
        SELECT 1 FROM _sales_input_items_v2 i
        WHERE i.ma_sp IS NULL
          AND i.ma_hash_sp IS NOT NULL
          AND i.ten_sp_chuan IS NOT NULL
          AND i.dac_trung_chuan IS NOT NULL
          AND i.ma_hash_sp = ct.ma_hash_sp
          AND i.ten_sp_chuan = ct.ten_sp_chuan
          AND i.dac_trung_chuan = ct.dac_trung_chuan
      )
    )
  ORDER BY ct.ma_sp ASC
  FOR UPDATE OF ct;

  -- BƯỚC 3.1: Xử lý các dòng chỉ định chính xác ma_sp TRƯỚC (có kiểm tra ngay_nhap <= ngay_ban)
  FOR r_item IN
    SELECT * FROM _sales_input_items_v2 WHERE ma_sp IS NOT NULL ORDER BY ord ASC
  LOOP
    SELECT s.ton_nhap, s.gia_nhap, s.ngay_nhap
    INTO v_ton_nhap, v_gia_nhap, v_batch_ngay_nhap
    FROM _sales_draft_stock_v2 s
    WHERE s.ma_sp = r_item.ma_sp;

    IF NOT FOUND THEN
      v_err_seq := v_err_seq + 1;
      INSERT INTO _sales_draft_errors_v2 (
        err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
      ) VALUES (
        v_err_seq, r_item.ord, r_item.row_index, r_item.ma_sp, r_item.ten_sp, r_item.dac_trung,
        r_item.so_luong, 0, 'Không tìm thấy mã lô sản phẩm ' || r_item.ma_sp
      );
    ELSIF v_batch_ngay_nhap > r_item.ngay_ban THEN
      v_err_seq := v_err_seq + 1;
      INSERT INTO _sales_draft_errors_v2 (
        err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
      ) VALUES (
        v_err_seq, r_item.ord, r_item.row_index, r_item.ma_sp, r_item.ten_sp, r_item.dac_trung,
        r_item.so_luong, 0,
        'Lô ' || r_item.ma_sp || ' có ngày nhập (' || to_char(v_batch_ngay_nhap, 'DD/MM/YYYY') ||
        ') sau ngày bán (' || to_char(r_item.ngay_ban, 'DD/MM/YYYY') || ')'
      );
    ELSIF v_ton_nhap < r_item.so_luong THEN
      v_err_seq := v_err_seq + 1;
      INSERT INTO _sales_draft_errors_v2 (
        err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
      ) VALUES (
        v_err_seq, r_item.ord, r_item.row_index, r_item.ma_sp, r_item.ten_sp, r_item.dac_trung,
        r_item.so_luong, v_ton_nhap, 'Tồn kho của lô ' || r_item.ma_sp || ' không đủ'
      );
      UPDATE _sales_draft_stock_v2 SET ton_nhap = 0 WHERE ma_sp = r_item.ma_sp;
    ELSE
      UPDATE _sales_draft_stock_v2
      SET ton_nhap = ton_nhap - r_item.so_luong
      WHERE ma_sp = r_item.ma_sp;

      v_alloc_seq := v_alloc_seq + 1;
      INSERT INTO _sales_draft_alloc_v2 (
        alloc_seq, item_ord, ma_sp, so_luong, don_gia, gia_von, thanh_tien
      ) VALUES (
        v_alloc_seq, r_item.ord, r_item.ma_sp, r_item.so_luong,
        r_item.don_gia, v_gia_nhap, ROUND(r_item.so_luong * r_item.don_gia, 2)
      );
    END IF;
  END LOOP;

  -- BƯỚC 3.2: Xử lý các dòng FIFO theo đủ bộ 3 (ma_hash_sp, ten_sp_chuan, dac_trung_chuan) & ngay_nhap <= ngay_ban
  FOR r_item IN
    SELECT * FROM _sales_input_items_v2 WHERE ma_sp IS NULL ORDER BY ord ASC
  LOOP
    IF r_item.ma_hash_sp IS NULL
       OR r_item.ten_sp_chuan IS NULL
       OR r_item.dac_trung_chuan IS NULL THEN
      v_err_seq := v_err_seq + 1;
      INSERT INTO _sales_draft_errors_v2 (
        err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
      ) VALUES (
        v_err_seq, r_item.ord, r_item.row_index, NULL, r_item.ten_sp, r_item.dac_trung,
        r_item.so_luong, 0,
        'Thiếu thông tin nhận diện sản phẩm bắt buộc cho FIFO (ma_hash_sp, ten_sp_chuan, dac_trung_chuan)'
      );
    ELSIF NOT EXISTS (
      SELECT 1 FROM _sales_draft_stock_v2 s
      WHERE s.ma_hash_sp = r_item.ma_hash_sp
        AND s.ten_sp_chuan = r_item.ten_sp_chuan
        AND s.dac_trung_chuan = r_item.dac_trung_chuan
    ) THEN
      v_err_seq := v_err_seq + 1;
      INSERT INTO _sales_draft_errors_v2 (
        err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
      ) VALUES (
        v_err_seq, r_item.ord, r_item.row_index, NULL, r_item.ten_sp, r_item.dac_trung,
        r_item.so_luong, 0, 'Không tìm thấy sản phẩm trong kho'
      );
    ELSE
      SELECT
        COALESCE(SUM(CASE WHEN s.ngay_nhap <= r_item.ngay_ban THEN s.ton_nhap ELSE 0 END), 0)::integer,
        COALESCE(SUM(s.ton_nhap), 0)::integer
      INTO v_ton_hop_le, v_ton_tong
      FROM _sales_draft_stock_v2 s
      WHERE s.ma_hash_sp = r_item.ma_hash_sp
        AND s.ten_sp_chuan = r_item.ten_sp_chuan
        AND s.dac_trung_chuan = r_item.dac_trung_chuan
        AND s.ton_nhap > 0;

      IF v_ton_hop_le < r_item.so_luong THEN
        IF v_ton_tong >= r_item.so_luong THEN
          v_ly_do := 'Tồn kho hợp lệ không đủ do có lô nhập sau ngày bán ' ||
            to_char(r_item.ngay_ban, 'DD/MM/YYYY') ||
            ' (tồn hợp lệ: ' || v_ton_hop_le || ', tổng tồn gồm lô nhập sau: ' || v_ton_tong || ')';
        ELSIF v_ton_tong > v_ton_hop_le THEN
          v_ly_do := 'Tồn kho không đủ (khả dụng theo ngày bán: ' || v_ton_hop_le ||
            ', còn ' || (v_ton_tong - v_ton_hop_le) || ' tồn thuộc lô nhập sau ngày bán)';
        ELSE
          v_ly_do := 'Tồn kho không đủ';
        END IF;

        v_err_seq := v_err_seq + 1;
        INSERT INTO _sales_draft_errors_v2 (
          err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
        ) VALUES (
          v_err_seq, r_item.ord, r_item.row_index, NULL, r_item.ten_sp, r_item.dac_trung,
          r_item.so_luong, v_ton_hop_le, v_ly_do
        );

        UPDATE _sales_draft_stock_v2
        SET ton_nhap = 0
        WHERE ma_hash_sp = r_item.ma_hash_sp
          AND ten_sp_chuan = r_item.ten_sp_chuan
          AND dac_trung_chuan = r_item.dac_trung_chuan
          AND ngay_nhap <= r_item.ngay_ban
          AND ton_nhap > 0;
      ELSE
        v_con_can := r_item.so_luong;
        FOR r_batch IN
          SELECT s.ma_sp, s.ton_nhap, s.gia_nhap
          FROM _sales_draft_stock_v2 s
          WHERE s.ma_hash_sp = r_item.ma_hash_sp
            AND s.ten_sp_chuan = r_item.ten_sp_chuan
            AND s.dac_trung_chuan = r_item.dac_trung_chuan
            AND s.ngay_nhap <= r_item.ngay_ban
            AND s.ton_nhap > 0
          ORDER BY s.ngay_nhap ASC, s.ma_sp ASC
        LOOP
          EXIT WHEN v_con_can <= 0;
          v_lay := LEAST(v_con_can, r_batch.ton_nhap);

          UPDATE _sales_draft_stock_v2
          SET ton_nhap = ton_nhap - v_lay
          WHERE ma_sp = r_batch.ma_sp;

          v_alloc_seq := v_alloc_seq + 1;
          INSERT INTO _sales_draft_alloc_v2 (
            alloc_seq, item_ord, ma_sp, so_luong, don_gia, gia_von, thanh_tien
          ) VALUES (
            v_alloc_seq, r_item.ord, r_batch.ma_sp, v_lay,
            r_item.don_gia, r_batch.gia_nhap, ROUND(v_lay * r_item.don_gia, 2)
          );

          v_con_can := v_con_can - v_lay;
        END LOOP;
      END IF;
    END IF;
  END LOOP;

  -- BƯỚC 4: Có bất kỳ lỗi nào -> không ghi thay đổi vào DB, trả về danh sách lỗi
  IF EXISTS (SELECT 1 FROM _sales_draft_errors_v2) THEN
    SELECT jsonb_agg(
      jsonb_build_object(
        'row_index', e.row_index,
        'ma_sp', e.ma_sp,
        'ten_sp', e.ten_sp,
        'dac_trung', e.dac_trung,
        'can_ban', e.can_ban,
        'ton_kha_dung', e.ton_kha_dung,
        'ly_do', e.ly_do
      )
      ORDER BY e.item_ord ASC, e.err_seq ASC
    )
    INTO v_errors
    FROM _sales_draft_errors_v2 e;

    RETURN jsonb_build_object(
      'success', false,
      'errors', COALESCE(v_errors, '[]'::jsonb)
    );
  END IF;

  -- BƯỚC 5: 100% hợp lệ -> tạo 1 don_hang, trừ tồn kho thật & ghi chi_tiet_don_hang
  v_date_prefix := 'BAN-' || to_char(v_ngay_gd AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYYMMDD') || '-';
  LOOP
    v_seq_val := nextval('public.don_hang_seq');
    v_ma_don_hang := v_date_prefix || upper(lpad(to_hex(((v_seq_val - 1) % 16777215) + 1), 6, '0'));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.don_hang
      WHERE user_id = v_user_id AND ma_don_hang = v_ma_don_hang
    );
  END LOOP;

  SELECT COALESCE(SUM(a.thanh_tien), 0)::numeric(15,2), COUNT(*)::integer
  INTO v_tong_tien, v_so_dong
  FROM _sales_draft_alloc_v2 a;

  INSERT INTO public.don_hang (
    user_id, ma_don_hang, loai_don, ngay_giao_dich,
    ten_file_goc, file_hash, tong_tien, ghi_chu, trang_thai
  ) VALUES (
    v_user_id, v_ma_don_hang, 'BAN', v_ngay_gd,
    p_ten_file_goc, p_file_hash, v_tong_tien, p_ghi_chu, 'HOAN_THANH'
  );

  UPDATE public.chi_tiet_san_pham ct
  SET so_luong_ton = s.ton_nhap,
      updated_at = now()
  FROM _sales_draft_stock_v2 s
  WHERE ct.user_id = v_user_id
    AND ct.ma_sp = s.ma_sp
    AND ct.so_luong_ton <> s.ton_nhap;

  INSERT INTO public.chi_tiet_don_hang (
    user_id, ma_don_hang, ma_sp, so_luong, don_gia, gia_von, thanh_tien
  )
  SELECT
    v_user_id, v_ma_don_hang, a.ma_sp, a.so_luong, a.don_gia, a.gia_von, a.thanh_tien
  FROM _sales_draft_alloc_v2 a
  ORDER BY a.item_ord ASC, a.alloc_seq ASC;

  RETURN jsonb_build_object(
    'success', true,
    'ma_don_hang', v_ma_don_hang,
    'tong_tien', v_tong_tien,
    'so_dong', v_so_dong
  );
END;
$$;

-- ============================================================================
-- 5. TẠO 2 RPC MỚI: update_product_category & update_product_alert_threshold
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_product_category(
  p_ma_hash_sp TEXT,
  p_ten_sp_chuan TEXT,
  p_dac_trung_chuan TEXT,
  p_ma_loai TEXT,
  p_ten_loai TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_hash TEXT;
  v_ten_chuan TEXT;
  v_dac_trung_chuan TEXT;
  v_ma_loai TEXT;
  v_ten_loai TEXT;
  v_updated_batches INTEGER := 0;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Vui lòng đăng nhập trước khi thực hiện.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text));

  v_hash := upper(btrim(COALESCE(p_ma_hash_sp, '')));
  v_ten_chuan := btrim(COALESCE(p_ten_sp_chuan, ''));
  v_dac_trung_chuan := COALESCE(NULLIF(btrim(COALESCE(p_dac_trung_chuan, '')), ''), 'STD');

  IF v_hash !~ '^[A-F0-9]{8}$' OR v_ten_chuan = '' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Thiếu thông tin nhận diện sản phẩm hợp lệ (ma_hash_sp, ten_sp_chuan, dac_trung_chuan).';
  END IF;

  v_ma_loai := public.normalize_ma_loai(p_ma_loai);
  v_ten_loai := CASE
    WHEN v_ma_loai = 'CHUNG' THEN 'Chưa phân loại'
    ELSE COALESCE(NULLIF(btrim(COALESCE(p_ten_loai, '')), ''), v_ma_loai)
  END;

  INSERT INTO public.loai_san_pham (user_id, ma_loai, ten_loai)
  VALUES (v_user_id, v_ma_loai, v_ten_loai)
  ON CONFLICT (user_id, ma_loai) DO NOTHING;

  -- Khóa & cập nhật đồng bộ toàn bộ lô trong chi_tiet_san_pham
  PERFORM 1
  FROM public.chi_tiet_san_pham ct
  WHERE ct.user_id = v_user_id
    AND ct.ma_hash_sp = v_hash
    AND ct.ten_sp_chuan = v_ten_chuan
    AND ct.dac_trung_chuan = v_dac_trung_chuan
  ORDER BY ct.ma_sp ASC
  FOR UPDATE;

  UPDATE public.chi_tiet_san_pham
  SET ma_loai = v_ma_loai,
      updated_at = now()
  WHERE user_id = v_user_id
    AND ma_hash_sp = v_hash
    AND ten_sp_chuan = v_ten_chuan
    AND dac_trung_chuan = v_dac_trung_chuan;

  GET DIAGNOSTICS v_updated_batches = ROW_COUNT;

  -- Đồng bộ anh_xa_ten_hang trong cùng transaction
  UPDATE public.anh_xa_ten_hang
  SET ma_loai = v_ma_loai
  WHERE user_id = v_user_id
    AND ma_hash_sp = v_hash
    AND ten_sp_chuan = v_ten_chuan
    AND dac_trung_chuan = v_dac_trung_chuan;

  RETURN jsonb_build_object(
    'success', true,
    'ma_loai', v_ma_loai,
    'updated_batches', v_updated_batches
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_product_alert_threshold(
  p_ma_hash_sp TEXT,
  p_ten_sp_chuan TEXT,
  p_dac_trung_chuan TEXT,
  p_muc_canh_bao INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_hash TEXT;
  v_ten_chuan TEXT;
  v_dac_trung_chuan TEXT;
  v_updated_batches INTEGER := 0;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Vui lòng đăng nhập trước khi thực hiện.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text));

  IF p_muc_canh_bao IS NULL OR p_muc_canh_bao < 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Mức cảnh báo phải là số nguyên >= 0 (0 = Tắt cảnh báo).';
  END IF;

  v_hash := upper(btrim(COALESCE(p_ma_hash_sp, '')));
  v_ten_chuan := btrim(COALESCE(p_ten_sp_chuan, ''));
  v_dac_trung_chuan := COALESCE(NULLIF(btrim(COALESCE(p_dac_trung_chuan, '')), ''), 'STD');

  IF v_hash !~ '^[A-F0-9]{8}$' OR v_ten_chuan = '' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Thiếu thông tin nhận diện sản phẩm hợp lệ (ma_hash_sp, ten_sp_chuan, dac_trung_chuan).';
  END IF;

  PERFORM 1
  FROM public.chi_tiet_san_pham ct
  WHERE ct.user_id = v_user_id
    AND ct.ma_hash_sp = v_hash
    AND ct.ten_sp_chuan = v_ten_chuan
    AND ct.dac_trung_chuan = v_dac_trung_chuan
  ORDER BY ct.ma_sp ASC
  FOR UPDATE;

  UPDATE public.chi_tiet_san_pham
  SET muc_canh_bao = p_muc_canh_bao,
      updated_at = now()
  WHERE user_id = v_user_id
    AND ma_hash_sp = v_hash
    AND ten_sp_chuan = v_ten_chuan
    AND dac_trung_chuan = v_dac_trung_chuan;

  GET DIAGNOSTICS v_updated_batches = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'muc_canh_bao', p_muc_canh_bao,
    'updated_batches', v_updated_batches
  );
END;
$$;

-- ============================================================================
-- 6. CẬP NHẬT RPC: get_dashboard_summary
--    Gom cảnh báo sắp hết hàng theo đủ bộ 3 (ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_dashboard_summary(
  p_from_date DATE,
  p_to_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_from_date DATE;
  v_to_date DATE;
  v_start_ts TIMESTAMPTZ;
  v_end_ts TIMESTAMPTZ;

  v_tong_doanh_thu NUMERIC(15,2) := 0;
  v_tong_gia_von NUMERIC(15,2) := 0;
  v_loi_nhuan_gop NUMERIC(15,2) := 0;
  v_gia_tri_ton_kho NUMERIC(15,2) := 0;
  v_bieu_do JSONB := '[]'::jsonb;
  v_canh_bao JSONB := '[]'::jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Vui lòng đăng nhập trước khi thực hiện.';
  END IF;

  v_to_date := COALESCE(p_to_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_from_date := COALESCE(p_from_date, (v_to_date - 29));

  IF v_from_date > v_to_date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Ngày bắt đầu (%) không được lớn hơn ngày kết thúc (%).', v_from_date, v_to_date;
  END IF;

  v_start_ts := (v_from_date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh');
  v_end_ts := ((v_to_date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh');

  -- 1. Tổng doanh thu, giá vốn, lợi nhuận gộp (loai_don = 'BAN' & trang_thai = 'HOAN_THANH')
  SELECT
    COALESCE(SUM(ct.thanh_tien), 0)::numeric(15,2),
    COALESCE(SUM(ROUND(ct.so_luong * ct.gia_von, 2)), 0)::numeric(15,2)
  INTO v_tong_doanh_thu, v_tong_gia_von
  FROM public.don_hang dh
  JOIN public.chi_tiet_don_hang ct
    ON ct.user_id = dh.user_id AND ct.ma_don_hang = dh.ma_don_hang
  WHERE dh.user_id = v_user_id
    AND dh.loai_don = 'BAN'
    AND dh.trang_thai = 'HOAN_THANH'
    AND dh.ngay_giao_dich >= v_start_ts
    AND dh.ngay_giao_dich < v_end_ts;

  v_loi_nhuan_gop := v_tong_doanh_thu - v_tong_gia_von;

  -- 2. Giá trị tồn kho hiện tại toàn bộ chi_tiet_san_pham
  SELECT COALESCE(SUM(ROUND(ctsp.so_luong_ton * ctsp.gia_nhap, 2)), 0)::numeric(15,2)
  INTO v_gia_tri_ton_kho
  FROM public.chi_tiet_san_pham ctsp
  WHERE ctsp.user_id = v_user_id;

  -- 3. Chuỗi biểu đồ theo ngày theo Asia/Ho_Chi_Minh
  IF (v_to_date - v_from_date) <= 3660 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'ngay', to_char(d.ngay, 'YYYY-MM-DD'),
          'doanh_thu', COALESCE(s.doanh_thu, 0)::numeric(15,2),
          'gia_von', COALESCE(s.gia_von, 0)::numeric(15,2),
          'loi_nhuan', (COALESCE(s.doanh_thu, 0) - COALESCE(s.gia_von, 0))::numeric(15,2)
        )
        ORDER BY d.ngay ASC
      ),
      '[]'::jsonb
    )
    INTO v_bieu_do
    FROM generate_series(v_from_date, v_to_date, INTERVAL '1 day') AS gs(ngay_ts)
    CROSS JOIN LATERAL (SELECT gs.ngay_ts::date AS ngay) d
    LEFT JOIN (
      SELECT
        (dh.ngay_giao_dich AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS ngay,
        SUM(ct.thanh_tien)::numeric(15,2) AS doanh_thu,
        SUM(ROUND(ct.so_luong * ct.gia_von, 2))::numeric(15,2) AS gia_von
      FROM public.don_hang dh
      JOIN public.chi_tiet_don_hang ct
        ON ct.user_id = dh.user_id AND ct.ma_don_hang = dh.ma_don_hang
      WHERE dh.user_id = v_user_id
        AND dh.loai_don = 'BAN'
        AND dh.trang_thai = 'HOAN_THANH'
        AND dh.ngay_giao_dich >= v_start_ts
        AND dh.ngay_giao_dich < v_end_ts
      GROUP BY (dh.ngay_giao_dich AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
    ) s ON s.ngay = d.ngay;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'ngay', to_char(s.ngay, 'YYYY-MM-DD'),
          'doanh_thu', s.doanh_thu,
          'gia_von', s.gia_von,
          'loi_nhuan', (s.doanh_thu - s.gia_von)::numeric(15,2)
        )
        ORDER BY s.ngay ASC
      ),
      '[]'::jsonb
    )
    INTO v_bieu_do
    FROM (
      SELECT
        (dh.ngay_giao_dich AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS ngay,
        SUM(ct.thanh_tien)::numeric(15,2) AS doanh_thu,
        SUM(ROUND(ct.so_luong * ct.gia_von, 2))::numeric(15,2) AS gia_von
      FROM public.don_hang dh
      JOIN public.chi_tiet_don_hang ct
        ON ct.user_id = dh.user_id AND ct.ma_don_hang = dh.ma_don_hang
      WHERE dh.user_id = v_user_id
        AND dh.loai_don = 'BAN'
        AND dh.trang_thai = 'HOAN_THANH'
        AND dh.ngay_giao_dich >= v_start_ts
        AND dh.ngay_giao_dich < v_end_ts
      GROUP BY (dh.ngay_giao_dich AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
    ) s;
  END IF;

  -- 4. Cảnh báo sắp hết hàng gom theo (ma_hash_sp, ten_sp_chuan, dac_trung_chuan)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'ma_hash_sp', w.ma_hash_sp,
        'ten_sp_chuan', w.ten_sp_chuan,
        'dac_trung_chuan', w.dac_trung_chuan,
        'ma_loai', w.ma_loai,
        'ten_sp', w.ten_sp,
        'dac_trung', w.dac_trung,
        'tong_so_luong_ton', w.tong_ton,
        'muc_canh_bao', w.muc_canh_bao
      )
      ORDER BY w.tong_ton ASC, w.ten_sp ASC
    ),
    '[]'::jsonb
  )
  INTO v_canh_bao
  FROM (
    SELECT
      ctsp.ma_hash_sp,
      ctsp.ten_sp_chuan,
      ctsp.dac_trung_chuan,
      MAX(ctsp.ma_loai) AS ma_loai,
      MAX(ctsp.ten_sp) AS ten_sp,
      MAX(ctsp.dac_trung) AS dac_trung,
      SUM(ctsp.so_luong_ton)::integer AS tong_ton,
      MAX(ctsp.muc_canh_bao)::integer AS muc_canh_bao
    FROM public.chi_tiet_san_pham ctsp
    WHERE ctsp.user_id = v_user_id
    GROUP BY ctsp.ma_hash_sp, ctsp.ten_sp_chuan, ctsp.dac_trung_chuan
    HAVING MAX(ctsp.muc_canh_bao) > 0
       AND SUM(ctsp.so_luong_ton) <= MAX(ctsp.muc_canh_bao)
  ) w;

  RETURN jsonb_build_object(
    'from_date', to_char(v_from_date, 'YYYY-MM-DD'),
    'to_date', to_char(v_to_date, 'YYYY-MM-DD'),
    'tong_doanh_thu', v_tong_doanh_thu,
    'tong_gia_von', v_tong_gia_von,
    'loi_nhuan_gop', v_loi_nhuan_gop,
    'gia_tri_ton_kho', v_gia_tri_ton_kho,
    'bieu_do_theo_ngay', v_bieu_do,
    'canh_bao_sap_het_hang', v_canh_bao
  );
END;
$$;

-- ============================================================================
-- 7. PHÂN QUYỀN CHO CÁC HÀM RPC MỚI
-- ============================================================================
REVOKE ALL ON FUNCTION public.update_product_category(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_product_alert_threshold(TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.update_product_category(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_product_alert_threshold(TEXT, TEXT, TEXT, INTEGER) TO authenticated, service_role;
