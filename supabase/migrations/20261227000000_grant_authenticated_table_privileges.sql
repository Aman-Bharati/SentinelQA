-- Grant explicit table privileges for RLS-protected user tables
-- Required on newer Supabase projects where default public schema privileges are not auto-granted to authenticated/anon.

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.projects,
  public.website_audits,
  public.crawl_jobs,
  public.queued_urls,
  public.crawl_results,
  public.project_competitors,
  public.user_profiles,
  public.seo_reports,
  public.keyword_targets,
  public.keyword_analysis_jobs,
  public.serp_snapshots,
  public.serp_results,
  public.ranking_observations
TO authenticated;

-- Allow anon to SELECT website_audits (strictly filtered by RLS policy: is_public = true)
GRANT SELECT ON TABLE public.website_audits TO anon;
