-- Phase 5A: Enable Row-Level Security on normalized audit child tables
-- Keeps audit_pages, audit_resources, and audit_issues strictly owner-scoped
-- (not exposed to anon even when parent website_audits.is_public = true).

ALTER TABLE audit_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_issues ENABLE ROW LEVEL SECURITY;

-- Ensure anonymous role has no direct table privileges
REVOKE ALL ON TABLE audit_pages FROM anon;
REVOKE ALL ON TABLE audit_resources FROM anon;
REVOKE ALL ON TABLE audit_issues FROM anon;

-- Grant standard DML to authenticated role (enforced by RLS below)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE audit_pages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE audit_resources TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE audit_issues TO authenticated;

-- audit_pages owner-only policies
DROP POLICY IF EXISTS "users_select_own_audit_pages" ON audit_pages;
CREATE POLICY "users_select_own_audit_pages"
ON audit_pages FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_pages.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_insert_own_audit_pages" ON audit_pages;
CREATE POLICY "users_insert_own_audit_pages"
ON audit_pages FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_pages.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_update_own_audit_pages" ON audit_pages;
CREATE POLICY "users_update_own_audit_pages"
ON audit_pages FOR UPDATE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_pages.audit_id
    AND wa.user_id = auth.uid()
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_pages.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_delete_own_audit_pages" ON audit_pages;
CREATE POLICY "users_delete_own_audit_pages"
ON audit_pages FOR DELETE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_pages.audit_id
    AND wa.user_id = auth.uid()
  )
);

-- audit_resources owner-only policies
DROP POLICY IF EXISTS "users_select_own_audit_resources" ON audit_resources;
CREATE POLICY "users_select_own_audit_resources"
ON audit_resources FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_resources.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_insert_own_audit_resources" ON audit_resources;
CREATE POLICY "users_insert_own_audit_resources"
ON audit_resources FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_resources.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_update_own_audit_resources" ON audit_resources;
CREATE POLICY "users_update_own_audit_resources"
ON audit_resources FOR UPDATE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_resources.audit_id
    AND wa.user_id = auth.uid()
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_resources.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_delete_own_audit_resources" ON audit_resources;
CREATE POLICY "users_delete_own_audit_resources"
ON audit_resources FOR DELETE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_resources.audit_id
    AND wa.user_id = auth.uid()
  )
);

-- audit_issues owner-only policies
DROP POLICY IF EXISTS "users_select_own_audit_issues" ON audit_issues;
CREATE POLICY "users_select_own_audit_issues"
ON audit_issues FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_issues.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_insert_own_audit_issues" ON audit_issues;
CREATE POLICY "users_insert_own_audit_issues"
ON audit_issues FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_issues.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_update_own_audit_issues" ON audit_issues;
CREATE POLICY "users_update_own_audit_issues"
ON audit_issues FOR UPDATE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_issues.audit_id
    AND wa.user_id = auth.uid()
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_issues.audit_id
    AND wa.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "users_delete_own_audit_issues" ON audit_issues;
CREATE POLICY "users_delete_own_audit_issues"
ON audit_issues FOR DELETE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM website_audits wa
    WHERE wa.id = audit_issues.audit_id
    AND wa.user_id = auth.uid()
  )
);
