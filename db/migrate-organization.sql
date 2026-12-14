\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=public;
SELECT pg_advisory_xact_lock(746221,1);
SELECT set_config('ajtool.runtime_role', :'runtime_role', true);
DO $$ BEGIN
 IF (SELECT array_agg(version ORDER BY version) FROM public.schema_migrations) IS DISTINCT FROM ARRAY['001','002','003'] THEN
   RAISE EXCEPTION 'A verified 003 destination is required';
 END IF;
END $$;
\ir migrations/004-organization-isolation.sql
UPDATE public.runtime_identity SET schema_version='004' WHERE schema_version='003';
SELECT public.ajtool_validate_schema();
INSERT INTO public.schema_migrations(version,checksum) VALUES ('004','0f287a1ca0b649b78376a327bb4328d9a25fbecf9846495a90595a1db812d655');
COMMIT;
