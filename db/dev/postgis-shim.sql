-- ตัวแทน PostGIS สำหรับเครื่องพัฒนาที่ไม่มี PostGIS เท่านั้น (scripts/db/local-db.sh ใช้ให้เอง) · ห้ามใช้กับ production
-- พิกัดเก็บเป็นข้อความ 'POINT(lng lat)' และมีเฉพาะฟังก์ชันที่ API ใช้: st_x, st_y, st_distance (เมตร, สูตร haversine)
CREATE DOMAIN public.geography AS text;
CREATE DOMAIN public.geometry AS text;
CREATE FUNCTION public.st_x(geometry) RETURNS float8 LANGUAGE sql IMMUTABLE AS
$$ SELECT split_part(trim(both 'POINT()' from $1), ' ', 1)::float8 $$;
CREATE FUNCTION public.st_y(geometry) RETURNS float8 LANGUAGE sql IMMUTABLE AS
$$ SELECT split_part(trim(both 'POINT()' from $1), ' ', 2)::float8 $$;
CREATE FUNCTION public.st_distance(geography, geography) RETURNS float8 LANGUAGE sql IMMUTABLE AS
$$ SELECT 2 * 6371008.8 * asin(sqrt(
     power(sin(radians(public.st_y($2::text::geometry) - public.st_y($1::text::geometry)) / 2), 2)
   + cos(radians(public.st_y($1::text::geometry))) * cos(radians(public.st_y($2::text::geometry)))
   * power(sin(radians(public.st_x($2::text::geometry) - public.st_x($1::text::geometry)) / 2), 2))) $$;
