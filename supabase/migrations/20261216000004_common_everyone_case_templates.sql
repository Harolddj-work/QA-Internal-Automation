-- Publish common browser cases while preserving existing templates and retirements.
INSERT INTO public.qa_case_templates (id, scope, name, content)
SELECT seed.id, 'team', seed.name, seed.content
FROM jsonb_to_recordset($templates$
[
  {
    "id": "89eeb4db-5e2e-458d-b323-372ea290a470",
    "name": "Reject an invalid login",
    "content": {
      "title": "Reject an invalid login",
      "precondition": "A test account is available and the login page accepts password sign-in.",
      "testData": "Email: {{email}}\nPassword: {{incorrect_password}}",
      "steps": "1. Navigate to {{login_url}}\n2. Fill {{email_selector}} with Email from Test Data\n3. Fill {{password_selector}} with Password from Test Data\n4. Click {{submit_selector}}",
      "expected": "The text \"{{error_message}}\" is displayed",
      "method": "exact"
    }
  },
  {
    "id": "89eeb4db-5e2e-458d-b323-372ea290a471",
    "name": "Check the password visibility toggle",
    "content": {
      "title": "Show and hide the password field",
      "precondition": "The password field starts masked and the visibility toggle can be used without entering a password.",
      "testData": "",
      "steps": "1. Navigate to {{login_url}}\n2. Click {{visibility_toggle_selector}}\n3. Wait for {{password_field_selector}}[type=\"text\"] to be visible\n4. Click {{visibility_toggle_selector}}",
      "expected": "{{password_field_selector}}[type=\"password\"] is visible",
      "method": "exact"
    }
  },
  {
    "id": "89eeb4db-5e2e-458d-b323-372ea290a472",
    "name": "Follow a link",
    "content": {
      "title": "Follow {{link_text}}",
      "precondition": "The link is available on the starting page and opens in the same tab.",
      "testData": "",
      "steps": "1. Navigate to {{page_url}}\n2. Click link \"{{link_text}}\"",
      "expected": "URL is {{destination_url}}",
      "method": "exact"
    }
  },
  {
    "id": "89eeb4db-5e2e-458d-b323-372ea290a473",
    "name": "Search for an item",
    "content": {
      "title": "Search for {{search_term}}",
      "precondition": "The item exists and is searchable.",
      "testData": "Search term: {{search_term}}",
      "steps": "1. Navigate to {{search_url}}\n2. Fill {{search_selector}} with Search term from Test Data\n3. Press Enter in {{search_selector}}",
      "expected": "The text \"{{expected_result}}\" is displayed",
      "method": "exact"
    }
  },
  {
    "id": "89eeb4db-5e2e-458d-b323-372ea290a474",
    "name": "Submit a valid form",
    "content": {
      "title": "Submit a valid form",
      "precondition": "The form accepts test data and the other required fields have valid defaults.",
      "testData": "Field value: {{field_value}}",
      "steps": "1. Navigate to {{form_url}}\n2. Fill {{field_selector}} with Field value from Test Data\n3. Click {{submit_selector}}",
      "expected": "The text \"{{confirmation_message}}\" is displayed",
      "method": "exact"
    }
  },
  {
    "id": "89eeb4db-5e2e-458d-b323-372ea290a475",
    "name": "Check a required field",
    "content": {
      "title": "Show a required-field validation message",
      "precondition": "The required field is empty and the form renders its validation message on the page.",
      "testData": "",
      "steps": "1. Navigate to {{form_url}}\n2. Click {{submit_selector}}",
      "expected": "The text \"{{validation_message}}\" is displayed",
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
