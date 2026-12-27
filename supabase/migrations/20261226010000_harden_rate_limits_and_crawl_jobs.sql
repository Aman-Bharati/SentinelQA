-- Phase 5C Hardening:
-- 1. Harden check_rate_limit with safe search_path, parameter validation, and expired-row cleanup
-- 2. Enforce at most one active crawl_job per project at the database level
-- 3. Provide atomic stale crawl-job expiration

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_limit integer DEFAULT 30,
  p_window_seconds integer DEFAULT 60
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_count integer;
BEGIN
  IF p_key IS NULL OR char_length(trim(p_key)) = 0 THEN
    RAISE EXCEPTION 'p_key must be non-empty';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 THEN
    RAISE EXCEPTION 'p_limit must be >= 1';
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'p_window_seconds must be >= 1';
  END IF;

  -- Opportunistic cleanup of expired windows to prevent unbounded table growth
  DELETE FROM public.rate_limits
  WHERE reset_at < v_now - interval '5 minutes';

  INSERT INTO public.rate_limits (key, count, reset_at)
  VALUES (p_key, 1, v_now + make_interval(secs => p_window_seconds))
  ON CONFLICT (key) DO UPDATE
  SET
    count = CASE
      WHEN public.rate_limits.reset_at <= v_now THEN 1
      ELSE public.rate_limits.count + 1
    END,
    reset_at = CASE
      WHEN public.rate_limits.reset_at <= v_now THEN v_now + make_interval(secs => p_window_seconds)
      ELSE public.rate_limits.reset_at
    END
  RETURNING count INTO v_count;

  RETURN v_count > p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;

-- Track last progress timestamp on crawl_jobs so legitimate multi-batch crawls are not falsely expired
ALTER TABLE public.crawl_jobs
ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.crawl_jobs
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

-- Expire stale active crawl jobs (>10 minutes without progress) so stuck jobs cannot block future crawls
CREATE OR REPLACE FUNCTION public.expire_stale_crawl_jobs(
  p_project_id uuid DEFAULT NULL,
  p_max_age_minutes integer DEFAULT 10
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_expired integer;
BEGIN
  IF p_max_age_minutes IS NULL OR p_max_age_minutes < 5 THEN
    RAISE EXCEPTION 'p_max_age_minutes must be >= 5';
  END IF;

  UPDATE public.crawl_jobs
  SET status = 'failed',
      updated_at = now()
  WHERE status IN ('pending', 'crawling')
    AND COALESCE(updated_at, created_at) < now() - make_interval(mins => p_max_age_minutes)
    AND (p_project_id IS NULL OR project_id = p_project_id)
    AND (auth.role() = 'service_role' OR user_id = auth.uid());

  GET DIAGNOSTICS v_expired = ROW_COUNT;
  RETURN v_expired;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_stale_crawl_jobs(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_stale_crawl_jobs(uuid, integer) TO authenticated, service_role;

-- Pre-migration safety: if older duplicate active jobs exist for a project, mark all but the newest as failed
UPDATE public.crawl_jobs
SET status = 'failed',
    updated_at = now()
WHERE id IN (
  SELECT id
  FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY created_at DESC, id DESC) AS rn
    FROM public.crawl_jobs
    WHERE project_id IS NOT NULL AND status IN ('pending', 'crawling')
  ) duplicates
  WHERE duplicates.rn > 1
);

-- Database-level guarantee: at most one active ('pending' or 'crawling') crawl job per project
CREATE UNIQUE INDEX IF NOT EXISTS idx_crawl_jobs_one_active_per_project
ON public.crawl_jobs (project_id)
WHERE project_id IS NOT NULL AND status IN ('pending', 'crawling');
