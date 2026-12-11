-- Minimum operational schema exercised by the end-to-end flow. The actual
-- provisioning migrations are applied separately from the official checkout.
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, cnpj text NOT NULL UNIQUE,
  contact_name text, contact_email text, contact_phone text, is_active boolean DEFAULT true,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES tenants(id), name text NOT NULL,
  document_number text, address text, phone text, email text, business_type text NOT NULL DEFAULT 'generic',
  trade_name varchar(160), logo_path varchar(500), created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE profiles (
  id uuid PRIMARY KEY, tenant_id uuid REFERENCES tenants(id), company_id uuid REFERENCES companies(id),
  role text, name text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
CREATE TABLE company_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES tenants(id),
  company_id uuid NOT NULL REFERENCES companies(id), user_id uuid NOT NULL, role text NOT NULL,
  is_active boolean NOT NULL DEFAULT true, invited_by_user_id uuid,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), UNIQUE(company_id,user_id)
);
