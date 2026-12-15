\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=public;
SELECT pg_advisory_xact_lock(746221,1);
SELECT set_config('ajtool.runtime_role', :'runtime_role', true);
DO $$ BEGIN
 IF (SELECT array_agg(version ORDER BY version) FROM public.schema_migrations) IS DISTINCT FROM ARRAY['001','002','003'] THEN
   RAISE EXCEPTION 'A verified 003 destination is required';
 END IF;
 IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE checksum IS DISTINCT FROM CASE version
   WHEN '001' THEN '5c5f8eed8ade4a6c6438bcf84f47d85d1da96a6cb5748f87638614c706331ccb'
   WHEN '002' THEN 'ded1fdb5fee5bd1cae54d6f2cf63653a8f341df39a05c38918cce896e7a37f3e'
   WHEN '003' THEN '1a1ae565e6122c3c9b901fbb4ae9e63fc95f79f12711cf5dbb506c887f0d52e7' END)
 OR EXISTS (SELECT 1 FROM public.runtime_identity WHERE schema_version <> '003') THEN
   RAISE EXCEPTION 'Unexpected 003 migration checksum or runtime version';
 END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_roles r WHERE r.rolname=current_setting('ajtool.runtime_role')
     AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
     AND NOT EXISTS (SELECT 1 FROM pg_roles other WHERE other.oid<>r.oid AND pg_has_role(r.oid,other.oid,'MEMBER'))
     AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relowner=r.oid)
     AND NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datname=current_database() AND d.datdba=r.oid)
 ) THEN RAISE EXCEPTION 'A dedicated unprivileged runtime role is required'; END IF;
END $$;
\ir migrations/004-organization-isolation.sql
UPDATE public.runtime_identity SET schema_version='004' WHERE schema_version='003';
SELECT public.ajtool_validate_schema();
INSERT INTO public.schema_migrations(version,checksum) VALUES ('004','0f287a1ca0b649b78376a327bb4328d9a25fbecf9846495a90595a1db812d655');
COMMIT;
