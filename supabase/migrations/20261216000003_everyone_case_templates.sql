-- Keep any existing team template with the same name, including a retired one.
INSERT INTO public.qa_case_templates (id, scope, name, content)
SELECT seed.id, 'team', seed.name, seed.content
FROM jsonb_to_recordset($templates$
[
  {
    "id": "bed50665-7b5e-4989-9312-b6781ac166c0",
    "name": "Open a URL",
    "content": {
      "title": "Open {{expected_heading}}",
      "precondition": "The browser has access to the target page.",
      "testData": "",
      "steps": "1. Navigate to {{page_url}}",
      "expected": "The \"{{expected_heading}}\" heading is visible",
      "method": "exact"
    }
  },
  {
    "id": "bed50665-7b5e-4989-9312-b6781ac166c1",
    "name": "Log in",
    "content": {
      "title": "Log in to {{application}}",
      "precondition": "An active test account is available.",
      "testData": "Email: {{email}}\nPassword: {{password}}",
      "steps": "1. Navigate to {{login_url}}\n2. Fill {{email_selector}} with Email from Test Data\n3. Fill {{password_selector}} with Password from Test Data\n4. Click {{submit_selector}}",
      "expected": "{{signed_in_selector}} is visible",
      "method": "exact"
    }
  }
]
$templates$::jsonb) AS seed(id uuid, name text, content jsonb)
WHERE NOT EXISTS (
  SELECT 1 FROM public.qa_case_templates t
  WHERE t.scope = 'team' AND lower(t.name) = lower(seed.name)
)
ON CONFLICT (id) DO NOTHING;
