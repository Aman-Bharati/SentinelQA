import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProjectDetailsView } from "../src/components/ProjectDetailsView";
import { AiFixEnginePanel } from "../src/components/AiFixEnginePanel";

vi.mock("../src/lib/supabase", () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } }, error: null }),
    },
    from: vi.fn((table) => {
      const chain = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        order: vi.fn(() => {
          if (table === "projects") {
            return Promise.resolve({
              data: [{ id: "proj-1", user_id: "user-1", name: "Demo Site", domain: "example.com", created_at: new Date().toISOString() }],
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        }),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
      return chain;
    }),
  },
}));

describe("Phase 5A Security & Cleanup Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enables owner-scoped RLS and revokes anon privileges on normalized audit tables", () => {
    const migrationPath = path.resolve(
      process.cwd(),
      "supabase/migrations/20261215000000_enable_rls_normalized_audit_tables.sql"
    );
    const sql = fs.readFileSync(migrationPath, "utf8");
    const sqlNoComments = sql.replace(/--.*$/gm, "");

    for (const table of ["audit_pages", "audit_resources", "audit_issues"]) {
      expect(sqlNoComments).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sqlNoComments).toContain(`REVOKE ALL ON TABLE ${table} FROM anon;`);
      expect(sqlNoComments).toContain(`wa.id = ${table}.audit_id`);
    }

    expect(sqlNoComments).toContain("wa.user_id = auth.uid()");
    expect(sqlNoComments).not.toMatch(/TO\s+anon\b/i);
    expect(sqlNoComments).not.toContain("is_public");
  });

  it("restricts website_audits anon access to is_public = true", () => {
    const shareMigrationPath = path.resolve(
      process.cwd(),
      "supabase/migrations/20261129000000_harden_public_shares_and_profiles.sql"
    );
    const sql = fs.readFileSync(shareMigrationPath, "utf8");

    expect(sql).toContain("USING (is_public = true)");
    expect(sql).toContain("protect_user_profile_subscription_tier");
  });

  it("hides simulated monitoring and experimental Keyword Intelligence in ProjectDetailsView", async () => {
    render(
      <ProjectDetailsView
        onSelectAudit={vi.fn()}
        onRunAudit={vi.fn()}
        loading={false}
      />
    );

    await waitFor(() => {
      expect(screen.getAllByText("Demo Site").length).toBeGreaterThan(0);
    });

    expect(screen.queryByText(/Continuous Audit Monitoring/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Next auto-crawl/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Keyword Intelligence/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Audit Records & Trends/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Competitor Intelligence/i })).toBeInTheDocument();
  });

  it("renames AI Fix Engine to Suggested Code Fixes in AiFixEnginePanel", () => {
    render(<AiFixEnginePanel aiFixes={null} />);
    expect(screen.getByText(/No suggested code fixes generated/i)).toBeInTheDocument();
    expect(screen.queryByText(/AI Fix Engine/i)).not.toBeInTheDocument();
  });
});
