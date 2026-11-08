"""QA job matrix for First Attempt HRMS. Generated from apps/web/app routes and apps/api/src modules (--init).
Prune and sharpen `verify` per job; `qa.py init --resync` reloads. Jobs that share state across areas: give one `lock`."""

JOBS = [
    {
        "id": "route:staff:/agency-registrations",
        "sheet": "Staff app",
        "area": "agency-registrations",
        "title": "/agency-registrations",
        "purpose": "Page /agency-registrations",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/agency-registrations/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/ai",
        "sheet": "Staff app",
        "area": "ai",
        "title": "/ai",
        "purpose": "Page /ai",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/ai/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/announcements",
        "sheet": "Staff app",
        "area": "announcements",
        "title": "/announcements",
        "purpose": "Page /announcements",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/announcements/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/attendance",
        "sheet": "Staff app",
        "area": "attendance",
        "title": "/attendance",
        "purpose": "Page /attendance",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/attendance/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/audit",
        "sheet": "Staff app",
        "area": "audit",
        "title": "/audit",
        "purpose": "Page /audit",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/audit/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/candidates",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates",
        "purpose": "Page /candidates",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/candidates/pipeline",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates/pipeline",
        "purpose": "Page /candidates/pipeline",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/pipeline/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/candidates/re-engage",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates/re-engage",
        "purpose": "Page /candidates/re-engage",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/re-engage/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/candidates/requests",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates/requests",
        "purpose": "Page /candidates/requests",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/requests/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/chat",
        "sheet": "Staff app",
        "area": "chat",
        "title": "/chat",
        "purpose": "Page /chat",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/chat/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/clients/onboarding",
        "sheet": "Staff app",
        "area": "clients",
        "title": "/clients/onboarding",
        "purpose": "Page /clients/onboarding",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/clients/onboarding/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/clients",
        "sheet": "Staff app",
        "area": "clients",
        "title": "/clients",
        "purpose": "Page /clients",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/clients/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/clients/renewals",
        "sheet": "Staff app",
        "area": "clients",
        "title": "/clients/renewals",
        "purpose": "Page /clients/renewals",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/clients/renewals/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/cost-sheet/funding",
        "sheet": "Staff app",
        "area": "cost-sheet",
        "title": "/cost-sheet/funding",
        "purpose": "Page /cost-sheet/funding",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/cost-sheet/funding/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/cost-sheet",
        "sheet": "Staff app",
        "area": "cost-sheet",
        "title": "/cost-sheet",
        "purpose": "Page /cost-sheet",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/cost-sheet/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/cost-sheet/profitability",
        "sheet": "Staff app",
        "area": "cost-sheet",
        "title": "/cost-sheet/profitability",
        "purpose": "Page /cost-sheet/profitability",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/cost-sheet/profitability/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/dashboard",
        "sheet": "Staff app",
        "area": "dashboard",
        "title": "/dashboard",
        "purpose": "Page /dashboard",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/dashboard/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/design",
        "sheet": "Staff app",
        "area": "design",
        "title": "/design",
        "purpose": "Page /design",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/design/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/employees",
        "sheet": "Staff app",
        "area": "employees",
        "title": "/employees",
        "purpose": "Page /employees",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/employees/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/expenses",
        "sheet": "Staff app",
        "area": "expenses",
        "title": "/expenses",
        "purpose": "Page /expenses",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/expenses/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/feedback",
        "sheet": "Staff app",
        "area": "feedback",
        "title": "/feedback",
        "purpose": "Page /feedback",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/feedback/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/follow-ups",
        "sheet": "Staff app",
        "area": "follow-ups",
        "title": "/follow-ups",
        "purpose": "Page /follow-ups",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/follow-ups/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/incentives",
        "sheet": "Staff app",
        "area": "incentives",
        "title": "/incentives",
        "purpose": "Page /incentives",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/incentives/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/interviews",
        "sheet": "Staff app",
        "area": "interviews",
        "title": "/interviews",
        "purpose": "Page /interviews",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/interviews/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/accounting-export",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/accounting-export",
        "purpose": "Page /invoices/accounting-export",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/accounting-export/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/billing-due",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/billing-due",
        "purpose": "Page /invoices/billing-due",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/billing-due/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/collections",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/collections",
        "purpose": "Page /invoices/collections",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/collections/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/deposits",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/deposits",
        "purpose": "Page /invoices/deposits",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/deposits/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/disputes",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/disputes",
        "purpose": "Page /invoices/disputes",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/disputes/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/drafts",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/drafts",
        "purpose": "Page /invoices/drafts",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/drafts/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/notes",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/notes",
        "purpose": "Page /invoices/notes",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/notes/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices",
        "purpose": "Page /invoices",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/receivables-aging",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/receivables-aging",
        "purpose": "Page /invoices/receivables-aging",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/receivables-aging/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/staffing/bulk",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/staffing/bulk",
        "purpose": "Page /invoices/staffing/bulk",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/staffing/bulk/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/staffing",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/staffing",
        "purpose": "Page /invoices/staffing",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/staffing/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/invoices/write-offs",
        "sheet": "Staff app",
        "area": "invoices",
        "title": "/invoices/write-offs",
        "purpose": "Page /invoices/write-offs",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/invoices/write-offs/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/joinings",
        "sheet": "Staff app",
        "area": "joinings",
        "title": "/joinings",
        "purpose": "Page /joinings",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/joinings/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/leads/channels",
        "sheet": "Staff app",
        "area": "leads",
        "title": "/leads/channels",
        "purpose": "Page /leads/channels",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/leads/channels/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/leads/data-log",
        "sheet": "Staff app",
        "area": "leads",
        "title": "/leads/data-log",
        "purpose": "Page /leads/data-log",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/leads/data-log/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/leads",
        "sheet": "Staff app",
        "area": "leads",
        "title": "/leads",
        "purpose": "Page /leads",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/leads/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/my-payslips",
        "sheet": "Staff app",
        "area": "my-payslips",
        "title": "/my-payslips",
        "purpose": "Page /my-payslips",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/my-payslips/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/my-performance",
        "sheet": "Staff app",
        "area": "my-performance",
        "title": "/my-performance",
        "purpose": "Page /my-performance",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/my-performance/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/payments",
        "sheet": "Staff app",
        "area": "payments",
        "title": "/payments",
        "purpose": "Page /payments",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/payments/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/payroll",
        "sheet": "Staff app",
        "area": "payroll",
        "title": "/payroll",
        "purpose": "Page /payroll",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/payroll/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/performance",
        "sheet": "Staff app",
        "area": "performance",
        "title": "/performance",
        "purpose": "Page /performance",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/performance/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/plan-billing",
        "sheet": "Staff app",
        "area": "plan-billing",
        "title": "/plan-billing",
        "purpose": "Page /plan-billing",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/plan-billing/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/platform-admins",
        "sheet": "Staff app",
        "area": "platform-admins",
        "title": "/platform-admins",
        "purpose": "Page /platform-admins",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/platform-admins/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/platform-billing",
        "sheet": "Staff app",
        "area": "platform-billing",
        "title": "/platform-billing",
        "purpose": "Page /platform-billing",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/platform-billing/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/platform-dashboard",
        "sheet": "Staff app",
        "area": "platform-dashboard",
        "title": "/platform-dashboard",
        "purpose": "Page /platform-dashboard",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/platform-dashboard/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/platform-usage",
        "sheet": "Staff app",
        "area": "platform-usage",
        "title": "/platform-usage",
        "purpose": "Page /platform-usage",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/platform-usage/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/policies",
        "sheet": "Staff app",
        "area": "policies",
        "title": "/policies",
        "purpose": "Page /policies",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/policies/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/reports",
        "sheet": "Staff app",
        "area": "reports",
        "title": "/reports",
        "purpose": "Page /reports",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/reports/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/requirements/[id]",
        "sheet": "Staff app",
        "area": "requirements",
        "title": "/requirements/[id]",
        "purpose": "Page /requirements/[id]",
        "verify": "Opens with a real record id; an unknown or out-of-scope id is 404 or No access, never another person's data",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/requirements/[id]/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/requirements",
        "sheet": "Staff app",
        "area": "requirements",
        "title": "/requirements",
        "purpose": "Page /requirements",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/requirements/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/settings",
        "sheet": "Staff app",
        "area": "settings",
        "title": "/settings",
        "purpose": "Page /settings",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/settings/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/sla",
        "sheet": "Staff app",
        "area": "sla",
        "title": "/sla",
        "purpose": "Page /sla",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/sla/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/subscription",
        "sheet": "Staff app",
        "area": "subscription",
        "title": "/subscription",
        "purpose": "Page /subscription",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/subscription/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/support",
        "sheet": "Staff app",
        "area": "support",
        "title": "/support",
        "purpose": "Page /support",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/support/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/tasks",
        "sheet": "Staff app",
        "area": "tasks",
        "title": "/tasks",
        "purpose": "Page /tasks",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/tasks/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/timesheets",
        "sheet": "Staff app",
        "area": "timesheets",
        "title": "/timesheets",
        "purpose": "Page /timesheets",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/timesheets/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/usage-analytics",
        "sheet": "Staff app",
        "area": "usage-analytics",
        "title": "/usage-analytics",
        "purpose": "Page /usage-analytics",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/usage-analytics/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/vendors/broadcasts",
        "sheet": "Staff app",
        "area": "vendors",
        "title": "/vendors/broadcasts",
        "purpose": "Page /vendors/broadcasts",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/vendors/broadcasts/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/vendors/onboarding",
        "sheet": "Staff app",
        "area": "vendors",
        "title": "/vendors/onboarding",
        "purpose": "Page /vendors/onboarding",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/vendors/onboarding/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/vendors",
        "sheet": "Staff app",
        "area": "vendors",
        "title": "/vendors",
        "purpose": "Page /vendors",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/vendors/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/vendors/performance",
        "sheet": "Staff app",
        "area": "vendors",
        "title": "/vendors/performance",
        "purpose": "Page /vendors/performance",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/vendors/performance/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/vendors/statement",
        "sheet": "Staff app",
        "area": "vendors",
        "title": "/vendors/statement",
        "purpose": "Page /vendors/statement",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/vendors/statement/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/vendors/tickets",
        "sheet": "Staff app",
        "area": "vendors",
        "title": "/vendors/tickets",
        "purpose": "Page /vendors/tickets",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/vendors/tickets/"
        ],
        "priority": 50
    },
    {
        "id": "route:public:/login",
        "sheet": "Public",
        "area": "auth",
        "title": "/login",
        "purpose": "Page /login",
        "verify": "Page works signed out; submit shows a clear result and a bad value shows a field error, with no console errors",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(auth)/login/"
        ],
        "priority": 50
    },
    {
        "id": "route:public:/onboard/[token]",
        "sheet": "Public",
        "area": "public",
        "title": "/onboard/[token]",
        "purpose": "Page /onboard/[token]",
        "verify": "Opens with a real record id; an unknown or out-of-scope id is 404 or No access, never another person's data",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(public)/onboard/[token]/"
        ],
        "priority": 50
    },
    {
        "id": "route:public:/register",
        "sheet": "Public",
        "area": "public",
        "title": "/register",
        "purpose": "Page /register",
        "verify": "Page works signed out; submit shows a clear result and a bad value shows a field error, with no console errors",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(public)/register/"
        ],
        "priority": 50
    },
    {
        "id": "route:public:/register/verify/[token]",
        "sheet": "Public",
        "area": "public",
        "title": "/register/verify/[token]",
        "purpose": "Page /register/verify/[token]",
        "verify": "Opens with a real record id; an unknown or out-of-scope id is 404 or No access, never another person's data",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(public)/register/verify/[token]/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor",
        "purpose": "Page /vendor",
        "verify": "Vendor session opens it and sees only its own records; a staff session or signed-out visitor is refused",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/vendor/(portal)/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor/login",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor/login",
        "purpose": "Page /vendor/login",
        "verify": "Vendor session opens it and sees only its own records; a staff session or signed-out visitor is refused",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/vendor/login/"
        ],
        "priority": 50
    },
    {
        "id": "route:public:/",
        "sheet": "Public",
        "area": "public",
        "title": "/",
        "purpose": "Root redirect",
        "verify": "Signed-in staff land in the app, a vendor on /vendor, a signed-out visitor on /login",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/page.tsx"
        ],
        "priority": 60
    },
    {
        "id": "api:agency-branding",
        "sheet": "API",
        "area": "agency-branding",
        "title": "/agency-branding",
        "purpose": "API module agency-branding",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/agency-branding/"
        ],
        "priority": 40
    },
    {
        "id": "api:agency-registrations",
        "sheet": "API",
        "area": "agency-registrations",
        "title": "/agency-registrations",
        "purpose": "API module agency-registrations",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/agency-registrations/"
        ],
        "priority": 40
    },
    {
        "id": "api:announcements",
        "sheet": "API",
        "area": "announcements",
        "title": "/announcements",
        "purpose": "API module announcements",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/announcements/"
        ],
        "priority": 40
    },
    {
        "id": "api:app-settings",
        "sheet": "API",
        "area": "app-settings",
        "title": "/app-settings",
        "purpose": "API module app-settings",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/app-settings/"
        ],
        "priority": 40
    },
    {
        "id": "api:assets",
        "sheet": "API",
        "area": "assets",
        "title": "/assets",
        "purpose": "API module assets",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/assets/"
        ],
        "priority": 40
    },
    {
        "id": "api:assistant",
        "sheet": "API",
        "area": "assistant",
        "title": "/assistant",
        "purpose": "API module assistant",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/assistant/"
        ],
        "priority": 40
    },
    {
        "id": "api:attendance",
        "sheet": "API",
        "area": "attendance",
        "title": "/attendance",
        "purpose": "API module attendance",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/attendance/"
        ],
        "priority": 40
    },
    {
        "id": "api:audit",
        "sheet": "API",
        "area": "audit",
        "title": "/audit",
        "purpose": "API module audit",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/audit/"
        ],
        "priority": 40
    },
    {
        "id": "api:auth",
        "sheet": "API",
        "area": "auth",
        "title": "/auth",
        "purpose": "API module auth",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/auth/"
        ],
        "priority": 40
    },
    {
        "id": "api:automation",
        "sheet": "API",
        "area": "automation",
        "title": "/automation",
        "purpose": "API module automation",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/automation/"
        ],
        "priority": 40
    },
    {
        "id": "api:billing-disputes",
        "sheet": "API",
        "area": "billing-disputes",
        "title": "/billing-disputes",
        "purpose": "API module billing-disputes",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/billing-disputes/"
        ],
        "priority": 40
    },
    {
        "id": "api:candidate-import",
        "sheet": "API",
        "area": "candidate-import",
        "title": "/candidate-import",
        "purpose": "API module candidate-import",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/candidate-import/"
        ],
        "priority": 40
    },
    {
        "id": "api:candidate-privacy",
        "sheet": "API",
        "area": "candidate-privacy",
        "title": "/candidate-privacy",
        "purpose": "API module candidate-privacy",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/candidate-privacy/"
        ],
        "priority": 40
    },
    {
        "id": "api:candidates",
        "sheet": "API",
        "area": "candidates",
        "title": "/candidates",
        "purpose": "API module candidates",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/candidates/"
        ],
        "priority": 40
    },
    {
        "id": "api:chat",
        "sheet": "API",
        "area": "chat",
        "title": "/chat",
        "purpose": "API module chat",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/chat/"
        ],
        "priority": 40
    },
    {
        "id": "api:client-deposits",
        "sheet": "API",
        "area": "client-deposits",
        "title": "/client-deposits",
        "purpose": "API module client-deposits",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/client-deposits/"
        ],
        "priority": 40
    },
    {
        "id": "api:client-onboarding",
        "sheet": "API",
        "area": "client-onboarding",
        "title": "/client-onboarding",
        "purpose": "API module client-onboarding",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/client-onboarding/"
        ],
        "priority": 40
    },
    {
        "id": "api:clients",
        "sheet": "API",
        "area": "clients",
        "title": "/clients",
        "purpose": "API module clients",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/clients/"
        ],
        "priority": 40
    },
    {
        "id": "api:collections",
        "sheet": "API",
        "area": "collections",
        "title": "/collections",
        "purpose": "API module collections",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/collections/"
        ],
        "priority": 40
    },
    {
        "id": "api:company-settings",
        "sheet": "API",
        "area": "company-settings",
        "title": "/company-settings",
        "purpose": "API module company-settings",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/company-settings/"
        ],
        "priority": 40
    },
    {
        "id": "api:cost-sheet",
        "sheet": "API",
        "area": "cost-sheet",
        "title": "/cost-sheet",
        "purpose": "API module cost-sheet",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/cost-sheet/"
        ],
        "priority": 40
    },
    {
        "id": "api:daily-counts",
        "sheet": "API",
        "area": "daily-counts",
        "title": "/daily-counts",
        "purpose": "API module daily-counts",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/daily-counts/"
        ],
        "priority": 40
    },
    {
        "id": "api:dashboard",
        "sheet": "API",
        "area": "dashboard",
        "title": "/dashboard",
        "purpose": "API module dashboard",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/dashboard/"
        ],
        "priority": 40
    },
    {
        "id": "api:data-log",
        "sheet": "API",
        "area": "data-log",
        "title": "/data-log",
        "purpose": "API module data-log",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/data-log/"
        ],
        "priority": 40
    },
    {
        "id": "api:data-migration",
        "sheet": "API",
        "area": "data-migration",
        "title": "/data-migration",
        "purpose": "API module data-migration",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/data-migration/"
        ],
        "priority": 40
    },
    {
        "id": "api:data-recovery",
        "sheet": "API",
        "area": "data-recovery",
        "title": "/data-recovery",
        "purpose": "API module data-recovery",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/data-recovery/"
        ],
        "priority": 40
    },
    {
        "id": "api:deduction-components",
        "sheet": "API",
        "area": "deduction-components",
        "title": "/deduction-components",
        "purpose": "API module deduction-components",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/deduction-components/"
        ],
        "priority": 40
    },
    {
        "id": "api:deduction-overrides",
        "sheet": "API",
        "area": "deduction-overrides",
        "title": "/deduction-overrides",
        "purpose": "API module deduction-overrides",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/deduction-overrides/"
        ],
        "priority": 40
    },
    {
        "id": "api:earning-components",
        "sheet": "API",
        "area": "earning-components",
        "title": "/earning-components",
        "purpose": "API module earning-components",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/earning-components/"
        ],
        "priority": 40
    },
    {
        "id": "api:employees",
        "sheet": "API",
        "area": "employees",
        "title": "/employees",
        "purpose": "API module employees",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/employees/"
        ],
        "priority": 40
    },
    {
        "id": "api:employer-contribution-components",
        "sheet": "API",
        "area": "employer-contribution-components",
        "title": "/employer-contribution-components",
        "purpose": "API module employer-contribution-components",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/employer-contribution-components/"
        ],
        "priority": 40
    },
    {
        "id": "api:employer-cost-exemptions",
        "sheet": "API",
        "area": "employer-cost-exemptions",
        "title": "/employer-cost-exemptions",
        "purpose": "API module employer-cost-exemptions",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/employer-cost-exemptions/"
        ],
        "priority": 40
    },
    {
        "id": "api:expenses",
        "sheet": "API",
        "area": "expenses",
        "title": "/expenses",
        "purpose": "API module expenses",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/expenses/"
        ],
        "priority": 40
    },
    {
        "id": "api:feedback",
        "sheet": "API",
        "area": "feedback",
        "title": "/feedback",
        "purpose": "API module feedback",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/feedback/"
        ],
        "priority": 40
    },
    {
        "id": "api:incentives",
        "sheet": "API",
        "area": "incentives",
        "title": "/incentives",
        "purpose": "API module incentives",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/incentives/"
        ],
        "priority": 40
    },
    {
        "id": "api:integrations",
        "sheet": "API",
        "area": "integrations",
        "title": "/integrations",
        "purpose": "API module integrations",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/integrations/"
        ],
        "priority": 40
    },
    {
        "id": "api:interviews",
        "sheet": "API",
        "area": "interviews",
        "title": "/interviews",
        "purpose": "API module interviews",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/interviews/"
        ],
        "priority": 40
    },
    {
        "id": "api:invoice-drafts",
        "sheet": "API",
        "area": "invoice-drafts",
        "title": "/invoice-drafts",
        "purpose": "API module invoice-drafts",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/invoice-drafts/"
        ],
        "priority": 40
    },
    {
        "id": "api:invoice-notes",
        "sheet": "API",
        "area": "invoice-notes",
        "title": "/invoice-notes",
        "purpose": "API module invoice-notes",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/invoice-notes/"
        ],
        "priority": 40
    },
    {
        "id": "api:invoices",
        "sheet": "API",
        "area": "invoices",
        "title": "/invoices",
        "purpose": "API module invoices",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/invoices/"
        ],
        "priority": 40
    },
    {
        "id": "api:joinings",
        "sheet": "API",
        "area": "joinings",
        "title": "/joinings",
        "purpose": "API module joinings",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/joinings/"
        ],
        "priority": 40
    },
    {
        "id": "api:leads",
        "sheet": "API",
        "area": "leads",
        "title": "/leads",
        "purpose": "API module leads",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/leads/"
        ],
        "priority": 40
    },
    {
        "id": "api:leave-policy",
        "sheet": "API",
        "area": "leave-policy",
        "title": "/leave-policy",
        "purpose": "API module leave-policy",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/leave-policy/"
        ],
        "priority": 40
    },
    {
        "id": "api:limits",
        "sheet": "API",
        "area": "limits",
        "title": "/limits",
        "purpose": "API module limits",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/limits/"
        ],
        "priority": 40
    },
    {
        "id": "api:mail",
        "sheet": "API",
        "area": "mail",
        "title": "/mail",
        "purpose": "API module mail",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/mail/"
        ],
        "priority": 40
    },
    {
        "id": "api:meetings",
        "sheet": "API",
        "area": "meetings",
        "title": "/meetings",
        "purpose": "API module meetings",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/meetings/"
        ],
        "priority": 40
    },
    {
        "id": "api:notifications",
        "sheet": "API",
        "area": "notifications",
        "title": "/notifications",
        "purpose": "API module notifications",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/notifications/"
        ],
        "priority": 40
    },
    {
        "id": "api:offer-letters",
        "sheet": "API",
        "area": "offer-letters",
        "title": "/offer-letters",
        "purpose": "API module offer-letters",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/offer-letters/"
        ],
        "priority": 40
    },
    {
        "id": "api:payments",
        "sheet": "API",
        "area": "payments",
        "title": "/payments",
        "purpose": "API module payments",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/payments/"
        ],
        "priority": 40
    },
    {
        "id": "api:payroll",
        "sheet": "API",
        "area": "payroll",
        "title": "/payroll",
        "purpose": "API module payroll",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/payroll/"
        ],
        "priority": 40
    },
    {
        "id": "api:payroll-disbursements",
        "sheet": "API",
        "area": "payroll-disbursements",
        "title": "/payroll-disbursements",
        "purpose": "API module payroll-disbursements",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/payroll-disbursements/"
        ],
        "priority": 40
    },
    {
        "id": "api:payroll-funding",
        "sheet": "API",
        "area": "payroll-funding",
        "title": "/payroll-funding",
        "purpose": "API module payroll-funding",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/payroll-funding/"
        ],
        "priority": 40
    },
    {
        "id": "api:payroll-profitability",
        "sheet": "API",
        "area": "payroll-profitability",
        "title": "/payroll-profitability",
        "purpose": "API module payroll-profitability",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/payroll-profitability/"
        ],
        "priority": 40
    },
    {
        "id": "api:performance",
        "sheet": "API",
        "area": "performance",
        "title": "/performance",
        "purpose": "API module performance",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/performance/"
        ],
        "priority": 40
    },
    {
        "id": "api:permissions",
        "sheet": "API",
        "area": "permissions",
        "title": "/permissions",
        "purpose": "API module permissions",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/permissions/"
        ],
        "priority": 40
    },
    {
        "id": "api:pipeline-config",
        "sheet": "API",
        "area": "pipeline-config",
        "title": "/pipeline-config",
        "purpose": "API module pipeline-config",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/pipeline-config/"
        ],
        "priority": 40
    },
    {
        "id": "api:platform-admins",
        "sheet": "API",
        "area": "platform-admins",
        "title": "/platform-admins",
        "purpose": "API module platform-admins",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/platform-admins/"
        ],
        "priority": 40
    },
    {
        "id": "api:platform-billing",
        "sheet": "API",
        "area": "platform-billing",
        "title": "/platform-billing",
        "purpose": "API module platform-billing",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/platform-billing/"
        ],
        "priority": 40
    },
    {
        "id": "api:platform-dashboard",
        "sheet": "API",
        "area": "platform-dashboard",
        "title": "/platform-dashboard",
        "purpose": "API module platform-dashboard",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/platform-dashboard/"
        ],
        "priority": 40
    },
    {
        "id": "api:policies",
        "sheet": "API",
        "area": "policies",
        "title": "/policies",
        "purpose": "API module policies",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/policies/"
        ],
        "priority": 40
    },
    {
        "id": "api:prescreening",
        "sheet": "API",
        "area": "prescreening",
        "title": "/prescreening",
        "purpose": "API module prescreening",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/prescreening/"
        ],
        "priority": 40
    },
    {
        "id": "api:presence",
        "sheet": "API",
        "area": "presence",
        "title": "/presence",
        "purpose": "API module presence",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/presence/"
        ],
        "priority": 40
    },
    {
        "id": "api:public-api",
        "sheet": "API",
        "area": "public-api",
        "title": "/public-api",
        "purpose": "API module public-api",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/public-api/"
        ],
        "priority": 40
    },
    {
        "id": "api:rejection-reasons",
        "sheet": "API",
        "area": "rejection-reasons",
        "title": "/rejection-reasons",
        "purpose": "API module rejection-reasons",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/rejection-reasons/"
        ],
        "priority": 40
    },
    {
        "id": "api:reports",
        "sheet": "API",
        "area": "reports",
        "title": "/reports",
        "purpose": "API module reports",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/reports/"
        ],
        "priority": 40
    },
    {
        "id": "api:requirements",
        "sheet": "API",
        "area": "requirements",
        "title": "/requirements",
        "purpose": "API module requirements",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/requirements/"
        ],
        "priority": 40
    },
    {
        "id": "api:retention",
        "sheet": "API",
        "area": "retention",
        "title": "/retention",
        "purpose": "API module retention",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/retention/"
        ],
        "priority": 40
    },
    {
        "id": "api:scheduled-reports",
        "sheet": "API",
        "area": "scheduled-reports",
        "title": "/scheduled-reports",
        "purpose": "API module scheduled-reports",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/scheduled-reports/"
        ],
        "priority": 40
    },
    {
        "id": "api:shifts",
        "sheet": "API",
        "area": "shifts",
        "title": "/shifts",
        "purpose": "API module shifts",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/shifts/"
        ],
        "priority": 40
    },
    {
        "id": "api:sla",
        "sheet": "API",
        "area": "sla",
        "title": "/sla",
        "purpose": "API module sla",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/sla/"
        ],
        "priority": 40
    },
    {
        "id": "api:stage-requests",
        "sheet": "API",
        "area": "stage-requests",
        "title": "/stage-requests",
        "purpose": "API module stage-requests",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/stage-requests/"
        ],
        "priority": 40
    },
    {
        "id": "api:submissions",
        "sheet": "API",
        "area": "submissions",
        "title": "/submissions",
        "purpose": "API module submissions",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/submissions/"
        ],
        "priority": 40
    },
    {
        "id": "api:subscriptions",
        "sheet": "API",
        "area": "subscriptions",
        "title": "/subscriptions",
        "purpose": "API module subscriptions",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/subscriptions/"
        ],
        "priority": 40
    },
    {
        "id": "api:support-requests",
        "sheet": "API",
        "area": "support-requests",
        "title": "/support-requests",
        "purpose": "API module support-requests",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/support-requests/"
        ],
        "priority": 40
    },
    {
        "id": "api:tasks",
        "sheet": "API",
        "area": "tasks",
        "title": "/tasks",
        "purpose": "API module tasks",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/tasks/"
        ],
        "priority": 40
    },
    {
        "id": "api:tax",
        "sheet": "API",
        "area": "tax",
        "title": "/tax",
        "purpose": "API module tax",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/tax/"
        ],
        "priority": 40
    },
    {
        "id": "api:timesheets",
        "sheet": "API",
        "area": "timesheets",
        "title": "/timesheets",
        "purpose": "API module timesheets",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/timesheets/"
        ],
        "priority": 40
    },
    {
        "id": "api:usage-analytics",
        "sheet": "API",
        "area": "usage-analytics",
        "title": "/usage-analytics",
        "purpose": "API module usage-analytics",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/usage-analytics/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-broadcasts",
        "sheet": "API",
        "area": "vendor-broadcasts",
        "title": "/vendor-broadcasts",
        "purpose": "API module vendor-broadcasts",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-broadcasts/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-document-requests",
        "sheet": "API",
        "area": "vendor-document-requests",
        "title": "/vendor-document-requests",
        "purpose": "API module vendor-document-requests",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-document-requests/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-onboarding",
        "sheet": "API",
        "area": "vendor-onboarding",
        "title": "/vendor-onboarding",
        "purpose": "API module vendor-onboarding",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-onboarding/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-payouts",
        "sheet": "API",
        "area": "vendor-payouts",
        "title": "/vendor-payouts",
        "purpose": "API module vendor-payouts",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-payouts/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-portal",
        "sheet": "API",
        "area": "vendor-portal",
        "title": "/vendor-portal",
        "purpose": "API module vendor-portal",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-portal/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-statement",
        "sheet": "API",
        "area": "vendor-statement",
        "title": "/vendor-statement",
        "purpose": "API module vendor-statement",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-statement/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-tickets",
        "sheet": "API",
        "area": "vendor-tickets",
        "title": "/vendor-tickets",
        "purpose": "API module vendor-tickets",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-tickets/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-visibility",
        "sheet": "API",
        "area": "vendor-visibility",
        "title": "/vendor-visibility",
        "purpose": "API module vendor-visibility",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-visibility/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendors",
        "sheet": "API",
        "area": "vendors",
        "title": "/vendors",
        "purpose": "API module vendors",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendors/"
        ],
        "priority": 40
    },
    {
        "id": "api:write-offs",
        "sheet": "API",
        "area": "write-offs",
        "title": "/write-offs",
        "purpose": "API module write-offs",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/write-offs/"
        ],
        "priority": 40
    }
]
