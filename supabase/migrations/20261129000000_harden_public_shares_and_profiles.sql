-- 1. Restrict public website_audits access to explicitly shared audits only
ALTER TABLE website_audits
ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false;

DROP POLICY IF EXISTS "public_select_website_audits" ON website_audits;
DROP POLICY IF EXISTS "public_select_shared_website_audits" ON website_audits;

CREATE POLICY "public_select_shared_website_audits"
ON website_audits
FOR SELECT
TO anon, authenticated
USING (is_public = true);

-- 2. Prevent authenticated clients from modifying subscription_tier directly
CREATE OR REPLACE FUNCTION protect_user_profile_subscription_tier()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF auth.role() = 'authenticated' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.subscription_tier := 'free';
    ELSIF TG_OP = 'UPDATE' THEN
      NEW.subscription_tier := OLD.subscription_tier;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_user_profile_subscription_tier ON user_profiles;
CREATE TRIGGER trg_protect_user_profile_subscription_tier
BEFORE INSERT OR UPDATE ON user_profiles
FOR EACH ROW
EXECUTE FUNCTION protect_user_profile_subscription_tier();
