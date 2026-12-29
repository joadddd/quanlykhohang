-- ============================================================================
-- QUẢN LÝ KHO HÀNG CÁ NHÂN - ĐỢT 1: SCHEMA, RLS POLICIES & ATOMIC RPCs
-- Timezone chuẩn: Asia/Ho_Chi_Minh (UTC+7)
-- ============================================================================

-- 1. Hàm chuẩn hóa mã loại sản phẩm (in hoa, bỏ dấu tiếng Việt, chỉ giữ A-Z0-9_)
CREATE OR REPLACE FUNCTION public.normalize_ma_loai(p_input TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_res TEXT;
BEGIN
  IF p_input IS NULL THEN
    RETURN NULL;
  END IF;

  v_res := btrim(p_input);
  v_res := replace(replace(v_res, 'đ', 'd'), 'Đ', 'D');
  v_res := normalize(v_res, NFD);
  v_res := regexp_replace(v_res, '[' || chr(768) || '-' || chr(879) || ']', '', 'g');
  v_res := upper(v_res);
  v_res := regexp_replace(v_res, '[\s\-]+', '_', 'g');
  v_res := regexp_replace(v_res, '[^A-Z0-9_]', '', 'g');
  v_res := regexp_replace(v_res, '_+', '_', 'g');
  v_res := btrim(v_res, '_');

  RETURN v_res;
END;
$$;

-- Sequence sinh hậu tố 6 ký tự cho mã đơn hàng
CREATE SEQUENCE IF NOT EXISTS public.don_hang_seq
  AS BIGINT
  START WITH 1
  INCREMENT BY 1
  NO MINVALUE
  NO MAXVALUE
  CACHE 1;

-- ============================================================================
-- 2. TẠO 4 BẢNG CHÍNH & 1 BẢNG PHỤ
-- ============================================================================

-- 2.1. loai_san_pham (Danh mục nhóm hàng)
CREATE TABLE public.loai_san_pham (
  user_id UUID NOT NULL DEFAULT auth.uid(),
  ma_loai TEXT NOT NULL,
  ten_loai TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT loai_san_pham_pkey PRIMARY KEY (user_id, ma_loai),
  CONSTRAINT loai_san_pham_ma_loai_chk CHECK (ma_loai ~ '^[A-Z0-9_]+$'),
  CONSTRAINT loai_san_pham_ten_loai_chk CHECK (btrim(ten_loai) <> '')
);

CREATE OR REPLACE FUNCTION public.trg_fn_loai_san_pham_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.ma_loai := public.normalize_ma_loai(NEW.ma_loai);
  IF NEW.ma_loai IS NULL OR NEW.ma_loai = '' THEN
    RAISE EXCEPTION 'Mã loại sản phẩm (ma_loai) không hợp lệ.';
  END IF;
  NEW.ten_loai := btrim(COALESCE(NEW.ten_loai, ''));
  IF NEW.ten_loai = '' THEN
    RAISE EXCEPTION 'Tên loại sản phẩm (ten_loai) không được để trống.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_loai_san_pham_before_write
  BEFORE INSERT OR UPDATE ON public.loai_san_pham
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_loai_san_pham_before_write();

-- 2.2. chi_tiet_san_pham (Quản lý từng lô hàng & tồn kho hiện tại)
CREATE TABLE public.chi_tiet_san_pham (
  user_id UUID NOT NULL DEFAULT auth.uid(),
  ma_sp TEXT NOT NULL,
  ma_loai TEXT NOT NULL,
  ma_hash_sp TEXT NOT NULL,
  ten_sp TEXT NOT NULL,
  ten_sp_chuan TEXT NOT NULL,
  dac_trung TEXT NOT NULL DEFAULT 'STD',
  dac_trung_chuan TEXT NOT NULL DEFAULT 'STD',
  ngay_nhap DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date),
  so_luong_ton INTEGER NOT NULL,
  gia_nhap NUMERIC(15,2) NOT NULL,
  muc_canh_bao INTEGER NOT NULL DEFAULT 5,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chi_tiet_san_pham_pkey PRIMARY KEY (user_id, ma_sp),
  CONSTRAINT chi_tiet_san_pham_loai_fk FOREIGN KEY (user_id, ma_loai)
    REFERENCES public.loai_san_pham(user_id, ma_loai),
  CONSTRAINT chi_tiet_san_pham_so_luong_ton_chk CHECK (so_luong_ton >= 0),
  CONSTRAINT chi_tiet_san_pham_gia_nhap_chk CHECK (gia_nhap >= 0),
  CONSTRAINT chi_tiet_san_pham_muc_canh_bao_chk CHECK (muc_canh_bao >= 0),
  CONSTRAINT chi_tiet_san_pham_ma_sp_chk CHECK (btrim(ma_sp) <> ''),
  CONSTRAINT chi_tiet_san_pham_ma_hash_chk CHECK (btrim(ma_hash_sp) <> ''),
  CONSTRAINT chi_tiet_san_pham_ten_sp_chk CHECK (btrim(ten_sp) <> '' AND btrim(ten_sp_chuan) <> ''),
  CONSTRAINT chi_tiet_san_pham_dac_trung_chk CHECK (btrim(dac_trung) <> '' AND btrim(dac_trung_chuan) <> '')
);

-- Index kết hợp phục vụ truy vấn FIFO nhanh & bao phủ luôn FK (user_id, ma_loai)
CREATE INDEX idx_chi_tiet_san_pham_fifo
  ON public.chi_tiet_san_pham (user_id, ma_loai, ma_hash_sp, ngay_nhap, ma_sp);

CREATE OR REPLACE FUNCTION public.trg_fn_chi_tiet_san_pham_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.ma_loai := public.normalize_ma_loai(NEW.ma_loai);
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_chi_tiet_san_pham_before_write
  BEFORE INSERT OR UPDATE ON public.chi_tiet_san_pham
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_chi_tiet_san_pham_before_write();

-- 2.3. don_hang (Lưu chung hóa đơn Nhập và Bán)
CREATE TABLE public.don_hang (
  user_id UUID NOT NULL DEFAULT auth.uid(),
  ma_don_hang TEXT NOT NULL,
  loai_don TEXT NOT NULL,
  ngay_giao_dich TIMESTAMPTZ NOT NULL DEFAULT now(),
  ten_file_goc TEXT,
  file_hash TEXT,
  tong_tien NUMERIC(15,2) NOT NULL DEFAULT 0,
  ghi_chu TEXT,
  trang_thai TEXT NOT NULL DEFAULT 'HOAN_THANH',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT don_hang_pkey PRIMARY KEY (user_id, ma_don_hang),
  CONSTRAINT don_hang_loai_don_chk CHECK (loai_don IN ('NHAP', 'BAN')),
  CONSTRAINT don_hang_tong_tien_chk CHECK (tong_tien >= 0),
  CONSTRAINT don_hang_trang_thai_chk CHECK (trang_thai IN ('HOAN_THANH', 'DA_HUY')),
  CONSTRAINT don_hang_ma_don_hang_chk CHECK (btrim(ma_don_hang) <> '')
);

CREATE INDEX idx_don_hang_file_hash
  ON public.don_hang (user_id, loai_don, file_hash);

CREATE INDEX idx_don_hang_thong_ke
  ON public.don_hang (user_id, loai_don, trang_thai, ngay_giao_dich);

-- 2.4. chi_tiet_don_hang (Chi tiết từng dòng sản phẩm trong hóa đơn)
CREATE TABLE public.chi_tiet_don_hang (
  ma_ctdh UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid(),
  ma_don_hang TEXT NOT NULL,
  ma_sp TEXT NOT NULL,
  so_luong INTEGER NOT NULL,
  don_gia NUMERIC(15,2) NOT NULL,
  gia_von NUMERIC(15,2) NOT NULL,
  thanh_tien NUMERIC(15,2) NOT NULL,
  CONSTRAINT chi_tiet_don_hang_pkey PRIMARY KEY (ma_ctdh),
  CONSTRAINT chi_tiet_don_hang_don_hang_fk FOREIGN KEY (user_id, ma_don_hang)
    REFERENCES public.don_hang(user_id, ma_don_hang) ON DELETE CASCADE,
  CONSTRAINT chi_tiet_don_hang_san_pham_fk FOREIGN KEY (user_id, ma_sp)
    REFERENCES public.chi_tiet_san_pham(user_id, ma_sp),
  CONSTRAINT chi_tiet_don_hang_so_luong_chk CHECK (so_luong > 0),
  CONSTRAINT chi_tiet_don_hang_don_gia_chk CHECK (don_gia >= 0),
  CONSTRAINT chi_tiet_don_hang_gia_von_chk CHECK (gia_von >= 0),
  CONSTRAINT chi_tiet_don_hang_thanh_tien_chk CHECK (thanh_tien >= 0)
);

CREATE INDEX idx_chi_tiet_don_hang_don_hang
  ON public.chi_tiet_don_hang (user_id, ma_don_hang);

CREATE INDEX idx_chi_tiet_don_hang_san_pham
  ON public.chi_tiet_don_hang (user_id, ma_sp);

-- 2.5. anh_xa_ten_hang (Ghi nhớ cách gọi viết tắt trên hóa đơn)
CREATE TABLE public.anh_xa_ten_hang (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid(),
  tu_khoa_goc TEXT NOT NULL,
  ma_loai TEXT NOT NULL,
  ten_sp TEXT NOT NULL,
  ten_sp_chuan TEXT NOT NULL,
  dac_trung TEXT NOT NULL DEFAULT 'STD',
  dac_trung_chuan TEXT NOT NULL DEFAULT 'STD',
  ma_hash_sp TEXT NOT NULL,
  CONSTRAINT anh_xa_ten_hang_pkey PRIMARY KEY (id),
  CONSTRAINT anh_xa_ten_hang_user_tu_khoa_key UNIQUE (user_id, tu_khoa_goc),
  CONSTRAINT anh_xa_ten_hang_loai_fk FOREIGN KEY (user_id, ma_loai)
    REFERENCES public.loai_san_pham(user_id, ma_loai),
  CONSTRAINT anh_xa_ten_hang_tu_khoa_chk CHECK (btrim(tu_khoa_goc) <> ''),
  CONSTRAINT anh_xa_ten_hang_ma_hash_chk CHECK (btrim(ma_hash_sp) <> '')
);

CREATE INDEX idx_anh_xa_ten_hang_loai
  ON public.anh_xa_ten_hang (user_id, ma_loai);

CREATE OR REPLACE FUNCTION public.trg_fn_anh_xa_ten_hang_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.ma_loai := public.normalize_ma_loai(NEW.ma_loai);
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_anh_xa_ten_hang_before_write
  BEFORE INSERT OR UPDATE ON public.anh_xa_ten_hang
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_anh_xa_ten_hang_before_write();

-- ============================================================================
-- 3. BẢO MẬT & ROW LEVEL SECURITY (RLS)
-- ============================================================================

ALTER TABLE public.loai_san_pham ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chi_tiet_san_pham ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.don_hang ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chi_tiet_don_hang ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anh_xa_ten_hang ENABLE ROW LEVEL SECURITY;

-- 3.1. loai_san_pham: SELECT, INSERT, UPDATE, DELETE
CREATE POLICY loai_san_pham_select_own ON public.loai_san_pham
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY loai_san_pham_insert_own ON public.loai_san_pham
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY loai_san_pham_update_own ON public.loai_san_pham
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY loai_san_pham_delete_own ON public.loai_san_pham
  FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- 3.2. chi_tiet_san_pham: SELECT, INSERT, UPDATE, DELETE
CREATE POLICY chi_tiet_san_pham_select_own ON public.chi_tiet_san_pham
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY chi_tiet_san_pham_insert_own ON public.chi_tiet_san_pham
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY chi_tiet_san_pham_update_own ON public.chi_tiet_san_pham
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY chi_tiet_san_pham_delete_own ON public.chi_tiet_san_pham
  FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- 3.3. anh_xa_ten_hang: SELECT, INSERT, UPDATE, DELETE
CREATE POLICY anh_xa_ten_hang_select_own ON public.anh_xa_ten_hang
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY anh_xa_ten_hang_insert_own ON public.anh_xa_ten_hang
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY anh_xa_ten_hang_update_own ON public.anh_xa_ten_hang
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY anh_xa_ten_hang_delete_own ON public.anh_xa_ten_hang
  FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- 3.4. don_hang: CHỈ SELECT, INSERT, UPDATE (KHÔNG CÓ POLICY DELETE)
CREATE POLICY don_hang_select_own ON public.don_hang
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY don_hang_insert_own ON public.don_hang
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY don_hang_update_own ON public.don_hang
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- 3.5. chi_tiet_don_hang: CHỈ SELECT, INSERT, UPDATE (KHÔNG CÓ POLICY DELETE)
CREATE POLICY chi_tiet_don_hang_select_own ON public.chi_tiet_don_hang
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY chi_tiet_don_hang_insert_own ON public.chi_tiet_don_hang
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY chi_tiet_don_hang_update_own ON public.chi_tiet_don_hang
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- ============================================================================
-- 4. CÁC HÀM POSTGRESQL RPC NGUYÊN TỬ (SECURITY INVOKER)
-- ============================================================================

-- 4.1. RPC Nhập kho: process_import_invoice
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

  v_base_ma_sp TEXT;
  v_escaped_base TEXT;
  v_target_ma_sp TEXT;
  v_suffix_num INTEGER;
  v_candidate_ma_sp TEXT;
  v_muc_canh_bao INTEGER;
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
  TRUNCATE TABLE _import_valid_items;

  -- BƯỚC 1: Kiểm tra hợp lệ 100% toàn bộ các dòng TRƯỚC KHI ghi vào DB
  FOR v_elem, v_ord IN
    SELECT elem, ord::integer FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord)
  LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % không phải đối tượng JSON hợp lệ.', v_ord;
    END IF;

    v_ma_loai := public.normalize_ma_loai(v_elem->>'ma_loai');
    IF v_ma_loai IS NULL OR v_ma_loai = '' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % thiếu hoặc sai mã loại sản phẩm (ma_loai).', v_ord;
    END IF;

    v_ten_loai := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'ten_loai', '')), ''), v_ma_loai);

    v_ten_sp := btrim(COALESCE(v_elem->>'ten_sp', ''));
    IF v_ten_sp = '' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % thiếu tên sản phẩm (ten_sp).', v_ord;
    END IF;

    v_ten_sp_chuan := btrim(COALESCE(v_elem->>'ten_sp_chuan', ''));
    IF v_ten_sp_chuan = '' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % thiếu tên sản phẩm chuẩn hóa (ten_sp_chuan).', v_ord;
    END IF;

    v_dac_trung := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'dac_trung', '')), ''), 'STD');
    v_dac_trung_chuan := NULLIF(btrim(COALESCE(v_elem->>'dac_trung_chuan', '')), '');
    IF v_dac_trung_chuan IS NULL THEN
      IF v_dac_trung = 'STD' THEN
        v_dac_trung_chuan := 'STD';
      ELSE
        RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % thiếu đặc trưng chuẩn hóa (dac_trung_chuan).', v_ord;
      END IF;
    END IF;

    v_ma_hash_sp := btrim(COALESCE(v_elem->>'ma_hash_sp', ''));
    IF v_ma_hash_sp = '' OR v_ma_hash_sp ~ '\s' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Dòng % có ma_hash_sp không hợp lệ.', v_ord;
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

  -- BƯỚC 2: Sinh mã đơn hàng NHAP-YYYYMMDD-XXXXXX theo múi giờ Asia/Ho_Chi_Minh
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

  -- BƯỚC 3: Xử lý tuần tự từng dòng nhập hàng
  FOR r_item IN SELECT * FROM _import_valid_items ORDER BY ord ASC
  LOOP
    INSERT INTO public.loai_san_pham (user_id, ma_loai, ten_loai)
    VALUES (v_user_id, r_item.ma_loai, r_item.ten_loai)
    ON CONFLICT (user_id, ma_loai) DO NOTHING;

    v_base_ma_sp := to_char(r_item.ngay_nhap, 'YYMMDD') || '-' || r_item.ma_loai || '-' || r_item.ma_hash_sp;
    v_escaped_base := regexp_replace(v_base_ma_sp, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g');

    -- Khóa các lô hiện có thuộc base_ma_sp hoặc base_ma_sp-XX theo ORDER BY ma_sp ASC
    PERFORM 1
    FROM public.chi_tiet_san_pham ct
    WHERE ct.user_id = v_user_id
      AND (ct.ma_sp = v_base_ma_sp OR ct.ma_sp ~ ('^' || v_escaped_base || '-[0-9]+$'))
    ORDER BY ct.ma_sp ASC
    FOR UPDATE;

    -- Tìm lô đã tồn tại khớp đồng thời gia_nhap, ten_sp_chuan, dac_trung_chuan
    v_target_ma_sp := NULL;
    SELECT ct.ma_sp
    INTO v_target_ma_sp
    FROM public.chi_tiet_san_pham ct
    WHERE ct.user_id = v_user_id
      AND (ct.ma_sp = v_base_ma_sp OR ct.ma_sp ~ ('^' || v_escaped_base || '-[0-9]+$'))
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

      -- Kế thừa muc_canh_bao từ lô trước đó của cùng (user_id, ma_loai, ma_hash_sp), mặc định 5
      v_muc_canh_bao := NULL;
      SELECT ct.muc_canh_bao
      INTO v_muc_canh_bao
      FROM public.chi_tiet_san_pham ct
      WHERE ct.user_id = v_user_id
        AND ct.ma_loai = r_item.ma_loai
        AND ct.ma_hash_sp = r_item.ma_hash_sp
      ORDER BY
        (ct.ten_sp_chuan = r_item.ten_sp_chuan AND ct.dac_trung_chuan = r_item.dac_trung_chuan) DESC,
        ct.ngay_nhap DESC,
        ct.updated_at DESC,
        ct.ma_sp DESC
      LIMIT 1;
      v_muc_canh_bao := COALESCE(v_muc_canh_bao, 5);

      INSERT INTO public.chi_tiet_san_pham (
        user_id, ma_sp, ma_loai, ma_hash_sp,
        ten_sp, ten_sp_chuan, dac_trung, dac_trung_chuan,
        ngay_nhap, so_luong_ton, gia_nhap, muc_canh_bao, updated_at
      ) VALUES (
        v_user_id, v_target_ma_sp, r_item.ma_loai, r_item.ma_hash_sp,
        r_item.ten_sp, r_item.ten_sp_chuan, r_item.dac_trung, r_item.dac_trung_chuan,
        r_item.ngay_nhap, r_item.so_luong, r_item.gia_nhap, v_muc_canh_bao, now()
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

-- 4.2. RPC Bán hàng (Exact batch + FIFO): process_sales_invoice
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
  v_elem JSONB;
  v_ord INTEGER;
  v_row_index_str TEXT;
  v_row_index INTEGER;
  v_ma_sp TEXT;
  v_ma_loai TEXT;
  v_ma_hash_sp TEXT;
  v_ten_sp TEXT;
  v_dac_trung TEXT;
  v_so_luong_str TEXT;
  v_so_luong INTEGER;
  v_don_gia_str TEXT;
  v_don_gia NUMERIC(15,2);

  r_item RECORD;
  r_batch RECORD;
  v_ton_nhap INTEGER;
  v_gia_nhap NUMERIC(15,2);
  v_ton_kha_dung INTEGER;
  v_con_can INTEGER;
  v_lay INTEGER;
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

  CREATE TEMP TABLE IF NOT EXISTS _sales_input_items (
    ord INTEGER PRIMARY KEY,
    row_index INTEGER NOT NULL,
    ma_sp TEXT,
    ma_loai TEXT,
    ma_hash_sp TEXT,
    ten_sp TEXT NOT NULL,
    dac_trung TEXT NOT NULL,
    so_luong INTEGER NOT NULL,
    don_gia NUMERIC(15,2) NOT NULL
  ) ON COMMIT DELETE ROWS;
  TRUNCATE TABLE _sales_input_items;

  CREATE TEMP TABLE IF NOT EXISTS _sales_draft_stock (
    ma_sp TEXT PRIMARY KEY,
    ma_loai TEXT NOT NULL,
    ma_hash_sp TEXT NOT NULL,
    ten_sp TEXT NOT NULL,
    dac_trung TEXT NOT NULL,
    ngay_nhap DATE NOT NULL,
    gia_nhap NUMERIC(15,2) NOT NULL,
    ton_nhap INTEGER NOT NULL
  ) ON COMMIT DELETE ROWS;
  TRUNCATE TABLE _sales_draft_stock;

  CREATE TEMP TABLE IF NOT EXISTS _sales_draft_alloc (
    alloc_seq INTEGER PRIMARY KEY,
    item_ord INTEGER NOT NULL,
    ma_sp TEXT NOT NULL,
    so_luong INTEGER NOT NULL,
    don_gia NUMERIC(15,2) NOT NULL,
    gia_von NUMERIC(15,2) NOT NULL,
    thanh_tien NUMERIC(15,2) NOT NULL
  ) ON COMMIT DELETE ROWS;
  TRUNCATE TABLE _sales_draft_alloc;

  CREATE TEMP TABLE IF NOT EXISTS _sales_draft_errors (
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
  TRUNCATE TABLE _sales_draft_errors;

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
    v_ma_loai := NULLIF(public.normalize_ma_loai(v_elem->>'ma_loai'), '');
    v_ma_hash_sp := NULLIF(btrim(COALESCE(v_elem->>'ma_hash_sp', '')), '');
    v_ten_sp := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'ten_sp', '')), ''), COALESCE(v_ma_sp, ''));
    v_dac_trung := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'dac_trung', '')), ''), 'STD');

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

    INSERT INTO _sales_input_items (
      ord, row_index, ma_sp, ma_loai, ma_hash_sp, ten_sp, dac_trung, so_luong, don_gia
    ) VALUES (
      v_ord, v_row_index, v_ma_sp, v_ma_loai, v_ma_hash_sp, v_ten_sp, v_dac_trung, v_so_luong, v_don_gia
    );
  END LOOP;

  -- BƯỚC 2: Khóa toàn bộ các lô liên quan theo ORDER BY ma_sp ASC FOR UPDATE & nạp vào bảng tồn kho nháp
  INSERT INTO _sales_draft_stock (
    ma_sp, ma_loai, ma_hash_sp, ten_sp, dac_trung, ngay_nhap, gia_nhap, ton_nhap
  )
  SELECT
    ct.ma_sp, ct.ma_loai, ct.ma_hash_sp, ct.ten_sp, ct.dac_trung,
    ct.ngay_nhap, ct.gia_nhap, ct.so_luong_ton
  FROM public.chi_tiet_san_pham ct
  WHERE ct.user_id = v_user_id
    AND (
      EXISTS (
        SELECT 1 FROM _sales_input_items i
        WHERE i.ma_sp IS NOT NULL AND i.ma_sp = ct.ma_sp
      )
      OR EXISTS (
        SELECT 1 FROM _sales_input_items i
        WHERE i.ma_sp IS NULL
          AND i.ma_loai IS NOT NULL
          AND i.ma_hash_sp IS NOT NULL
          AND i.ma_loai = ct.ma_loai
          AND i.ma_hash_sp = ct.ma_hash_sp
      )
    )
  ORDER BY ct.ma_sp ASC
  FOR UPDATE OF ct;

  -- BƯỚC 3.1: Trừ nháp các dòng chỉ định chính xác ma_sp TRƯỚC
  FOR r_item IN
    SELECT * FROM _sales_input_items WHERE ma_sp IS NOT NULL ORDER BY ord ASC
  LOOP
    SELECT s.ton_nhap, s.gia_nhap
    INTO v_ton_nhap, v_gia_nhap
    FROM _sales_draft_stock s
    WHERE s.ma_sp = r_item.ma_sp;

    IF NOT FOUND THEN
      v_err_seq := v_err_seq + 1;
      INSERT INTO _sales_draft_errors (
        err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
      ) VALUES (
        v_err_seq, r_item.ord, r_item.row_index, r_item.ma_sp, r_item.ten_sp, r_item.dac_trung,
        r_item.so_luong, 0, 'Không tìm thấy mã lô sản phẩm ' || r_item.ma_sp
      );
    ELSIF v_ton_nhap < r_item.so_luong THEN
      v_err_seq := v_err_seq + 1;
      INSERT INTO _sales_draft_errors (
        err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
      ) VALUES (
        v_err_seq, r_item.ord, r_item.row_index, r_item.ma_sp, r_item.ten_sp, r_item.dac_trung,
        r_item.so_luong, v_ton_nhap, 'Tồn kho của lô ' || r_item.ma_sp || ' không đủ'
      );
      UPDATE _sales_draft_stock SET ton_nhap = 0 WHERE ma_sp = r_item.ma_sp;
    ELSE
      UPDATE _sales_draft_stock
      SET ton_nhap = ton_nhap - r_item.so_luong
      WHERE ma_sp = r_item.ma_sp;

      v_alloc_seq := v_alloc_seq + 1;
      INSERT INTO _sales_draft_alloc (
        alloc_seq, item_ord, ma_sp, so_luong, don_gia, gia_von, thanh_tien
      ) VALUES (
        v_alloc_seq, r_item.ord, r_item.ma_sp, r_item.so_luong,
        r_item.don_gia, v_gia_nhap, ROUND(r_item.so_luong * r_item.don_gia, 2)
      );
    END IF;
  END LOOP;

  -- BƯỚC 3.2: Trừ nháp các dòng theo FIFO (ma_loai, ma_hash_sp) trên phần tồn kho nháp còn lại (ton_nhap > 0)
  FOR r_item IN
    SELECT * FROM _sales_input_items WHERE ma_sp IS NULL ORDER BY ord ASC
  LOOP
    IF r_item.ma_loai IS NULL OR r_item.ma_hash_sp IS NULL OR NOT EXISTS (
      SELECT 1 FROM _sales_draft_stock s
      WHERE s.ma_loai = r_item.ma_loai AND s.ma_hash_sp = r_item.ma_hash_sp
    ) THEN
      v_err_seq := v_err_seq + 1;
      INSERT INTO _sales_draft_errors (
        err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
      ) VALUES (
        v_err_seq, r_item.ord, r_item.row_index, NULL, r_item.ten_sp, r_item.dac_trung,
        r_item.so_luong, 0, 'Không tìm thấy sản phẩm trong kho'
      );
    ELSE
      SELECT COALESCE(SUM(s.ton_nhap), 0)::integer
      INTO v_ton_kha_dung
      FROM _sales_draft_stock s
      WHERE s.ma_loai = r_item.ma_loai
        AND s.ma_hash_sp = r_item.ma_hash_sp
        AND s.ton_nhap > 0;

      IF v_ton_kha_dung < r_item.so_luong THEN
        v_err_seq := v_err_seq + 1;
        INSERT INTO _sales_draft_errors (
          err_seq, item_ord, row_index, ma_sp, ten_sp, dac_trung, can_ban, ton_kha_dung, ly_do
        ) VALUES (
          v_err_seq, r_item.ord, r_item.row_index, NULL, r_item.ten_sp, r_item.dac_trung,
          r_item.so_luong, v_ton_kha_dung, 'Tồn kho không đủ'
        );
        UPDATE _sales_draft_stock
        SET ton_nhap = 0
        WHERE ma_loai = r_item.ma_loai
          AND ma_hash_sp = r_item.ma_hash_sp
          AND ton_nhap > 0;
      ELSE
        v_con_can := r_item.so_luong;
        FOR r_batch IN
          SELECT s.ma_sp, s.ton_nhap, s.gia_nhap
          FROM _sales_draft_stock s
          WHERE s.ma_loai = r_item.ma_loai
            AND s.ma_hash_sp = r_item.ma_hash_sp
            AND s.ton_nhap > 0
          ORDER BY s.ngay_nhap ASC, s.ma_sp ASC
        LOOP
          EXIT WHEN v_con_can <= 0;
          v_lay := LEAST(v_con_can, r_batch.ton_nhap);

          UPDATE _sales_draft_stock
          SET ton_nhap = ton_nhap - v_lay
          WHERE ma_sp = r_batch.ma_sp;

          v_alloc_seq := v_alloc_seq + 1;
          INSERT INTO _sales_draft_alloc (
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

  -- BƯỚC 4: Nếu có bất kỳ lỗi nào -> KHÔNG ghi bất kỳ thay đổi nào vào DB, trả về danh sách lỗi
  IF EXISTS (SELECT 1 FROM _sales_draft_errors) THEN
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
    FROM _sales_draft_errors e;

    RETURN jsonb_build_object(
      'success', false,
      'errors', COALESCE(v_errors, '[]'::jsonb)
    );
  END IF;

  -- BƯỚC 5: 100% hợp lệ -> Ghi đơn hàng, trừ tồn kho thật & lưu chi tiết từng lô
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
  FROM _sales_draft_alloc a;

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
  FROM _sales_draft_stock s
  WHERE ct.user_id = v_user_id
    AND ct.ma_sp = s.ma_sp
    AND ct.so_luong_ton <> s.ton_nhap;

  INSERT INTO public.chi_tiet_don_hang (
    user_id, ma_don_hang, ma_sp, so_luong, don_gia, gia_von, thanh_tien
  )
  SELECT
    v_user_id, v_ma_don_hang, a.ma_sp, a.so_luong, a.don_gia, a.gia_von, a.thanh_tien
  FROM _sales_draft_alloc a
  ORDER BY a.item_ord ASC, a.alloc_seq ASC;

  RETURN jsonb_build_object(
    'success', true,
    'ma_don_hang', v_ma_don_hang,
    'tong_tien', v_tong_tien,
    'so_dong', v_so_dong
  );
END;
$$;

-- 4.3. RPC Hủy hóa đơn: cancel_invoice
CREATE OR REPLACE FUNCTION public.cancel_invoice(
  p_ma_don_hang TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_ma_don TEXT;
  v_loai_don TEXT;
  v_trang_thai TEXT;
  v_insufficient JSONB;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Vui lòng đăng nhập trước khi thực hiện.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text));

  v_ma_don := NULLIF(btrim(COALESCE(p_ma_don_hang, '')), '');
  IF v_ma_don IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Mã đơn hàng (p_ma_don_hang) không được để trống.';
  END IF;

  SELECT dh.loai_don, dh.trang_thai
  INTO v_loai_don, v_trang_thai
  FROM public.don_hang dh
  WHERE dh.user_id = v_user_id
    AND dh.ma_don_hang = v_ma_don
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'message', 'Không tìm thấy đơn hàng ' || v_ma_don || '.'
    );
  END IF;

  IF v_trang_thai <> 'HOAN_THANH' THEN
    RETURN jsonb_build_object(
      'success', false,
      'message', 'Chỉ có thể hủy đơn hàng đang ở trạng thái HOAN_THANH (trạng thái hiện tại: ' || v_trang_thai || ').'
    );
  END IF;

  -- Khóa toàn bộ các lô liên quan theo ORDER BY ma_sp ASC FOR UPDATE
  PERFORM 1
  FROM public.chi_tiet_san_pham ct
  WHERE ct.user_id = v_user_id
    AND ct.ma_sp IN (
      SELECT DISTINCT ctdh.ma_sp
      FROM public.chi_tiet_don_hang ctdh
      WHERE ctdh.user_id = v_user_id
        AND ctdh.ma_don_hang = v_ma_don
    )
  ORDER BY ct.ma_sp ASC
  FOR UPDATE;

  IF v_loai_don = 'BAN' THEN
    UPDATE public.chi_tiet_san_pham ct
    SET so_luong_ton = ct.so_luong_ton + agg.tong_so_luong,
        updated_at = now()
    FROM (
      SELECT ctdh.ma_sp, SUM(ctdh.so_luong)::integer AS tong_so_luong
      FROM public.chi_tiet_don_hang ctdh
      WHERE ctdh.user_id = v_user_id
        AND ctdh.ma_don_hang = v_ma_don
      GROUP BY ctdh.ma_sp
    ) agg
    WHERE ct.user_id = v_user_id
      AND ct.ma_sp = agg.ma_sp;

    UPDATE public.don_hang
    SET trang_thai = 'DA_HUY'
    WHERE user_id = v_user_id
      AND ma_don_hang = v_ma_don;

    RETURN jsonb_build_object(
      'success', true,
      'ma_don_hang', v_ma_don,
      'loai_don', v_loai_don,
      'trang_thai', 'DA_HUY'
    );

  ELSIF v_loai_don = 'NHAP' THEN
    SELECT jsonb_agg(
      jsonb_build_object(
        'ma_sp', agg.ma_sp,
        'ten_sp', ct.ten_sp,
        'dac_trung', ct.dac_trung,
        'can_tru', agg.tong_so_luong,
        'so_luong_ton', COALESCE(ct.so_luong_ton, 0),
        'thieu', agg.tong_so_luong - COALESCE(ct.so_luong_ton, 0)
      )
      ORDER BY agg.ma_sp ASC
    )
    INTO v_insufficient
    FROM (
      SELECT ctdh.ma_sp, SUM(ctdh.so_luong)::integer AS tong_so_luong
      FROM public.chi_tiet_don_hang ctdh
      WHERE ctdh.user_id = v_user_id
        AND ctdh.ma_don_hang = v_ma_don
      GROUP BY ctdh.ma_sp
    ) agg
    LEFT JOIN public.chi_tiet_san_pham ct
      ON ct.user_id = v_user_id AND ct.ma_sp = agg.ma_sp
    WHERE COALESCE(ct.so_luong_ton, 0) < agg.tong_so_luong;

    IF v_insufficient IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'message', 'Không thể hủy đơn nhập vì tồn kho hiện tại của một số lô không đủ để hoàn trừ.',
        'insufficient_batches', v_insufficient
      );
    END IF;

    UPDATE public.chi_tiet_san_pham ct
    SET so_luong_ton = ct.so_luong_ton - agg.tong_so_luong,
        updated_at = now()
    FROM (
      SELECT ctdh.ma_sp, SUM(ctdh.so_luong)::integer AS tong_so_luong
      FROM public.chi_tiet_don_hang ctdh
      WHERE ctdh.user_id = v_user_id
        AND ctdh.ma_don_hang = v_ma_don
      GROUP BY ctdh.ma_sp
    ) agg
    WHERE ct.user_id = v_user_id
      AND ct.ma_sp = agg.ma_sp;

    UPDATE public.don_hang
    SET trang_thai = 'DA_HUY'
    WHERE user_id = v_user_id
      AND ma_don_hang = v_ma_don;

    RETURN jsonb_build_object(
      'success', true,
      'ma_don_hang', v_ma_don,
      'loai_don', v_loai_don,
      'trang_thai', 'DA_HUY'
    );
  END IF;

  RAISE EXCEPTION 'INVALID_STATE: Loại đơn hàng không hợp lệ (%).', v_loai_don;
END;
$$;

-- 4.4. RPC Thống kê Dashboard: get_dashboard_summary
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

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text));

  v_to_date := COALESCE(p_to_date, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_from_date := COALESCE(p_from_date, (v_to_date - 29));

  IF v_from_date > v_to_date THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Ngày bắt đầu (%) không được lớn hơn ngày kết thúc (%).', v_from_date, v_to_date;
  END IF;

  v_start_ts := (v_from_date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh');
  v_end_ts := ((v_to_date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh');

  -- 1. Tổng doanh thu, giá vốn, lợi nhuận gộp (chỉ loai_don = 'BAN' & trang_thai = 'HOAN_THANH')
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

  -- 2. Giá trị tồn kho toàn bộ chi_tiet_san_pham
  SELECT COALESCE(SUM(ROUND(ctsp.so_luong_ton * ctsp.gia_nhap, 2)), 0)::numeric(15,2)
  INTO v_gia_tri_ton_kho
  FROM public.chi_tiet_san_pham ctsp
  WHERE ctsp.user_id = v_user_id;

  -- 3. Chuỗi dữ liệu biểu đồ theo ngày (ngay, doanh_thu, loi_nhuan) theo Asia/Ho_Chi_Minh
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

  -- 4. Cảnh báo sắp hết hàng: gom theo (ma_loai, ma_hash_sp), MAX(muc_canh_bao) > 0 & SUM(so_luong_ton) <= MAX(muc_canh_bao)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'ma_loai', w.ma_loai,
        'ma_hash_sp', w.ma_hash_sp,
        'ten_sp', w.ten_sp,
        'dac_trung', w.dac_trung,
        'tong_so_luong_ton', w.tong_ton,
        'muc_canh_bao', w.muc_canh_bao
      )
      ORDER BY w.tong_ton ASC, w.ma_loai ASC, w.ten_sp ASC
    ),
    '[]'::jsonb
  )
  INTO v_canh_bao
  FROM (
    SELECT
      ctsp.ma_loai,
      ctsp.ma_hash_sp,
      (array_agg(ctsp.ten_sp ORDER BY ctsp.ngay_nhap DESC, ctsp.ma_sp DESC))[1] AS ten_sp,
      (array_agg(ctsp.dac_trung ORDER BY ctsp.ngay_nhap DESC, ctsp.ma_sp DESC))[1] AS dac_trung,
      SUM(ctsp.so_luong_ton)::integer AS tong_ton,
      MAX(ctsp.muc_canh_bao)::integer AS muc_canh_bao
    FROM public.chi_tiet_san_pham ctsp
    WHERE ctsp.user_id = v_user_id
    GROUP BY ctsp.ma_loai, ctsp.ma_hash_sp
    HAVING MAX(ctsp.muc_canh_bao) > 0
       AND SUM(ctsp.so_luong_ton) <= MAX(muc_canh_bao)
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
-- 5. PHÂN QUYỀN (GRANTS & REVOKES)
-- ============================================================================

REVOKE ALL ON TABLE
  public.loai_san_pham,
  public.chi_tiet_san_pham,
  public.don_hang,
  public.chi_tiet_don_hang,
  public.anh_xa_ten_hang
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.loai_san_pham,
  public.chi_tiet_san_pham,
  public.anh_xa_ten_hang
TO authenticated;

REVOKE DELETE ON TABLE
  public.don_hang,
  public.chi_tiet_don_hang
FROM authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.don_hang,
  public.chi_tiet_don_hang
TO authenticated;

REVOKE ALL ON SEQUENCE public.don_hang_seq FROM anon;
GRANT USAGE, SELECT ON SEQUENCE public.don_hang_seq TO authenticated;

REVOKE ALL ON FUNCTION public.normalize_ma_loai(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.process_import_invoice(TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.process_sales_invoice(TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_invoice(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_dashboard_summary(DATE, DATE) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.normalize_ma_loai(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_import_invoice(TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_sales_invoice(TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_invoice(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_dashboard_summary(DATE, DATE) TO authenticated, service_role;
