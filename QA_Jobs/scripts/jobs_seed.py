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
    },
    {
        "id": "api:attendance-rules",
        "sheet": "API",
        "area": "attendance-rules",
        "title": "/attendance-rules",
        "purpose": "API module attendance-rules",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/attendance-rules/"
        ],
        "priority": 40
    },
    {
        "id": "api:client-prospects",
        "sheet": "API",
        "area": "client-prospects",
        "title": "/client-prospects",
        "purpose": "API module client-prospects",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/client-prospects/"
        ],
        "priority": 40
    },
    {
        "id": "api:job-applications",
        "sheet": "API",
        "area": "job-applications",
        "title": "/job-applications",
        "purpose": "API module job-applications",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/job-applications/"
        ],
        "priority": 40
    },
    {
        "id": "api:login-windows",
        "sheet": "API",
        "area": "login-windows",
        "title": "/login-windows",
        "purpose": "API module login-windows",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/login-windows/"
        ],
        "priority": 40
    },
    {
        "id": "api:notification-events",
        "sheet": "API",
        "area": "notification-events",
        "title": "/notification-events",
        "purpose": "API module notification-events",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/notification-events/"
        ],
        "priority": 40
    },
    {
        "id": "api:payroll-cycle-policy",
        "sheet": "API",
        "area": "payroll-cycle-policy",
        "title": "/payroll-cycle-policy",
        "purpose": "API module payroll-cycle-policy",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/payroll-cycle-policy/"
        ],
        "priority": 40
    },
    {
        "id": "api:platform-notification-events",
        "sheet": "API",
        "area": "platform-notification-events",
        "title": "/platform-notification-events",
        "purpose": "API module platform-notification-events",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; the list is the fixed platform-wide catalogue of notification kinds (not paginated by design); a PUT changes the DB row (read back); required kinds cannot be switched off",
        "tool": "api",
        "code_paths": [
            "apps/api/src/platform-notification-events/"
        ],
        "priority": 40
    },
    {
        "id": "api:replacement-cases",
        "sheet": "API",
        "area": "replacement-cases",
        "title": "/replacement-cases",
        "purpose": "API module replacement-cases",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/replacement-cases/"
        ],
        "priority": 40
    },
    {
        "id": "api:saved-builder-reports",
        "sheet": "API",
        "area": "saved-builder-reports",
        "title": "/saved-builder-reports",
        "purpose": "API module saved-builder-reports",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/saved-builder-reports/"
        ],
        "priority": 40
    },
    {
        "id": "api:saved-report-filters",
        "sheet": "API",
        "area": "saved-report-filters",
        "title": "/saved-report-filters",
        "purpose": "API module saved-report-filters",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/saved-report-filters/"
        ],
        "priority": 40
    },
    {
        "id": "api:vendor-registration",
        "sheet": "API",
        "area": "vendor-registration",
        "title": "/vendor-registration",
        "purpose": "API module vendor-registration",
        "verify": "Unauthenticated call is 401; wrong-role call is 403; list is paginated and scoped to the caller; a write changes the DB row (read back)",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-registration/"
        ],
        "priority": 40
    },
    {
        "id": "route:staff:/mapped-vendors",
        "sheet": "Staff app",
        "area": "mapped-vendors",
        "title": "/mapped-vendors",
        "purpose": "Page /mapped-vendors",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/mapped-vendors/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/platform-notifications",
        "sheet": "Staff app",
        "area": "platform-notifications",
        "title": "/platform-notifications",
        "purpose": "Page /platform-notifications",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/platform-notifications/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/platform-vendor-agreement",
        "sheet": "Staff app",
        "area": "platform-vendor-agreement",
        "title": "/platform-vendor-agreement",
        "purpose": "Page /platform-vendor-agreement",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/platform-vendor-agreement/"
        ],
        "priority": 50
    },
    {
        "id": "api:usage-analytics:seats",
        "sheet": "API",
        "area": "usage-analytics",
        "title": "api:usage-analytics:seats",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "The seat count on GET /usage-analytics equals the number of users the seat rule should count (read the code and the plan docs for which users count: active, not archived, roles); explain every user the count includes or excludes and match it to the DB. A count that disagrees with the rule is a fail.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/usage-analytics/"
        ],
        "priority": 60,
        "lock": "usage-analytics"
    },
    {
        "id": "flow:invoice-chain-app",
        "sheet": "Flows",
        "area": "invoices",
        "title": "flow:invoice-chain-app",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "With no direct SQL inserts at all: create a client with commercial terms, a requirement, a candidate, submit and move the candidate through every stage to Joined, record the client approval / fee the app needs, all through the app's UI or API as the roles that own each step. Then Accounts raises the invoice from /invoices in the browser; the invoice row and amount (paise, GST) match the client's terms and persist after reload.",
        "tool": "playwright",
        "code_paths": [
            "apps/api/src/invoices/",
            "apps/api/src/joinings/",
            "apps/api/src/submissions/",
            "apps/web/app/(app)/invoices/"
        ],
        "priority": 60,
        "lock": "invoices"
    },
    {
        "id": "flow:staffing-invoice-chain-app",
        "sheet": "Flows",
        "area": "invoices",
        "title": "flow:staffing-invoice-chain-app",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "With no direct SQL inserts at all: create a payroll staffing client, deploy employees to it, record and approve their timesheets (record, verify, client approval with evidence), run payroll so payslips exist, all through the app. Then raise the staffing invoice on /invoices/staffing for one client and on /invoices/staffing/bulk for a second client; both invoices are written with the right amounts and show after reload; re-raise is refused.",
        "tool": "playwright",
        "code_paths": [
            "apps/api/src/invoices/",
            "apps/api/src/payroll/",
            "apps/api/src/timesheets/",
            "apps/web/app/(app)/invoices/staffing/"
        ],
        "priority": 60,
        "lock": "invoices"
    },
    {
        "id": "flow:vendor-approval-app",
        "sheet": "Flows",
        "area": "vendors",
        "title": "flow:vendor-approval-app",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "With no direct SQL: a vendor registers through a registration link (public token routes), completes onboarding, and staff approve it through the app so verificationStatus becomes APPROVED. The approved vendor then appears for vendor-recruiter mapping, can be mapped to the recruiter (visible on /mapped-vendors), and receives a vendor broadcast. A revoked or unknown registration token is refused.",
        "tool": "playwright",
        "code_paths": [
            "apps/api/src/vendors/",
            "apps/api/src/vendor-onboarding/",
            "apps/api/src/vendor-registration/",
            "apps/web/app/(app)/vendors/"
        ],
        "priority": 60,
        "lock": "vendors"
    },
    {
        "id": "api:vendor-payouts:pay",
        "sheet": "API",
        "area": "vendor-payouts",
        "title": "api:vendor-payouts:pay",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "A vendor payout created by the app from a vendor candidate's joining (no SQL) goes through every route: hold, release, pay (pay succeeds and is read back: paid status, amount in paise, paid date), and every other route in the controllers. Afterwards GET /vendors/:id/statement and /export show the payout and payment lines with correct totals. Each refused transition returns the right code.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-payouts/",
            "apps/api/src/vendor-statement/"
        ],
        "priority": 60,
        "lock": "vendor-payouts"
    },
    {
        "id": "api:timesheets:lifecycle",
        "sheet": "API",
        "area": "timesheets",
        "title": "api:timesheets:lifecycle",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "Exercise every timesheets route not covered before: verify, reopen, reverse-approval, evidence upload and download, client-approval (with evidence), plus missing. Each state change is read back from the DB and writes an audit row; each wrong-role and wrong-state call is refused with the right code; downloaded evidence matches the uploaded bytes.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/timesheets/"
        ],
        "priority": 60,
        "lock": "timesheets"
    },
    {
        "id": "api:vendor-tickets:evidence",
        "sheet": "API",
        "area": "vendor-tickets",
        "title": "api:vendor-tickets:evidence",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "A vendor user raises a ticket through the vendor-portal tickets controller with an evidence file; staff see it, download the evidence (bytes match), upload staff evidence, review and resolve; the vendor sees the resolution. Every route in both ticket controllers is exercised; another vendor cannot see or download it (404).",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-tickets/",
            "apps/api/src/vendor-portal/"
        ],
        "priority": 60,
        "lock": "vendor-tickets"
    },
    {
        "id": "api:vendor-broadcasts:scope",
        "sheet": "API",
        "area": "vendor-broadcasts",
        "title": "api:vendor-broadcasts:scope",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "A broadcast created by Manager deepa.manager is not visible to the second Manager deepa.manager2 (list empty or without it, detail and recipients 404), and Manager2 cannot send to vendors outside their scope. Every route of the controller is exercised.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-broadcasts/"
        ],
        "priority": 60,
        "lock": "vendor-broadcasts"
    },
    {
        "id": "api:vendor-portal:writes",
        "sheet": "API",
        "area": "vendor-portal",
        "title": "api:vendor-portal:writes",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "Every vendor-portal write route (submit candidate, update/withdraw submission, seats update and remove, profile, documents, agreement acceptance, and any other write in the controllers) and the SLA responses are exercised as the vendor main login and a seat; each write is read back from the DB; seat-forbidden routes give 403; another vendor's records give 404.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-portal/"
        ],
        "priority": 60,
        "lock": "vendor-portal"
    },
    {
        "id": "api:replacement-cases:link-reminder",
        "sheet": "API",
        "area": "replacement-cases",
        "title": "api:replacement-cases:link-reminder",
        "purpose": "Gap from run 20261127-9d65",
        "verify": "Using fixtures made through the app (no SQL): the link route links a replacement candidate to an open case and the email-reminder route sends/records a reminder; both are read back from the DB; wrong role and out-of-scope calls are refused with the right code.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/replacement-cases/"
        ],
        "priority": 60,
        "lock": "replacement-cases"
    },
    {
        "id": "api:timesheets:validation",
        "sheet": "API",
        "area": "timesheets",
        "title": "api:timesheets:validation",
        "purpose": "Gap from run 20261127-da7f",
        "verify": "Every refusal path of the timesheets routes: verify before the deployment month has fully passed is 409 NOT_PAST; day validation rejects a future day, a duplicate day, a bad status and minutes over 1440 (400 with field errors); reverse-approval on an ineligible timesheet is refused with the right code; a write without X-Requested-With is refused; an unauthenticated write is 401. Nothing is written by a refused call (DB read-back).",
        "tool": "api",
        "code_paths": [
            "apps/api/src/timesheets/"
        ],
        "priority": 60,
        "lock": "timesheets"
    },
    {
        "id": "flow:vendor-approval-ui",
        "sheet": "Flows",
        "area": "vendors",
        "title": "flow:vendor-approval-ui",
        "purpose": "Gap from run 20261127-da7f",
        "verify": "In the browser only: a vendor fills and submits the registration form at /vendor-register/<token> (including the draft-save and resume path, and the draft-link email, which must arrive in the SMTP sink log /tmp/qa1127-smtp/mail.log); a vendor also registers through the agency public page (POST /vendor-registration/agency/:token path, via its page); submitting without required documents shows the missing-documents error (400). Staff then verify each step and approve the vendor by clicking in /vendors; verificationStatus becomes APPROVED in the DB.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/vendor-register/",
            "apps/web/app/(app)/vendors/",
            "apps/api/src/vendor-registration/"
        ],
        "priority": 60,
        "lock": "vendors"
    },
    {
        "id": "api:vendor-payouts:manager-approve-pdf",
        "sheet": "API",
        "area": "vendor-payouts",
        "title": "api:vendor-payouts:manager-approve-pdf",
        "purpose": "Gap from run 20261127-da7f",
        "verify": "A Manager successfully approves a payout of a vendor they own once its replacement period has passed (build the fixture through the app with a joining date old enough), read back from the DB; and a vendor downloads the agreement PDF for a payout that carries an agreement version (200, application/pdf, non-empty), while another vendor gets 404.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-payouts/",
            "apps/api/src/vendor-portal/"
        ],
        "priority": 60,
        "lock": "vendor-payouts"
    },
    {
        "id": "api:invoices-staffing:scope-draft",
        "sheet": "API",
        "area": "invoices",
        "title": "api:invoices-staffing:scope-draft",
        "purpose": "Gap from run 20261127-da7f",
        "verify": "Staffing invoice routes (sites, preview, raise, bulk get/post, draft save) enforce roles (401 unauth, 403 for Manager/TL/Recruiter as the guards say) and scope (404 for a client outside the caller's scope); GET /invoices/staffing/sites body lists exactly the caller's eligible sites; Save as draft writes a DRAFT invoice that is read back and can be raised later; the client-approval evidence download GET /timesheets/:id/evidence/:evidenceId returns the uploaded bytes.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/invoices/",
            "apps/api/src/timesheets/"
        ],
        "priority": 60,
        "lock": "invoices"
    },
    {
        "id": "flow:invoice-igst",
        "sheet": "Flows",
        "area": "invoices",
        "title": "flow:invoice-igst",
        "purpose": "Gap from run 20261127-da7f",
        "verify": "Through the app only: a client whose GSTIN state differs from the agency's state is billed for a joined candidate; Accounts raises the invoice in the browser and it carries IGST 18% (no CGST/SGST), amounts in paise match the client's terms, and it persists after reload.",
        "tool": "playwright",
        "code_paths": [
            "apps/api/src/invoices/",
            "apps/web/app/(app)/invoices/"
        ],
        "priority": 60,
        "lock": "invoices"
    },
    {
        "id": "api:replacement-cases:reminder-main",
        "sheet": "API",
        "area": "replacement-cases",
        "title": "api:replacement-cases:reminder-main",
        "purpose": "Gap from run 20261127-da7f",
        "verify": "On the main API :4100 (SMTP now points to a local sink; messages land in /tmp/qa1127-smtp/mail.log): the email-reminder route sends a reminder for an open case to the right recipients incl. cc, the message appears in the sink log, the case's reminder record is written (DB read-back); an out-of-scope Manager gets 404 (not 409); wrong role 403.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/replacement-cases/",
            "apps/api/src/mail/"
        ],
        "priority": 60,
        "lock": "replacement-cases"
    },
    {
        "id": "api:vendor-intake:submit-paths",
        "sheet": "API",
        "area": "vendor-registration",
        "title": "api:vendor-intake:submit-paths",
        "purpose": "Gap from run 20261127-39e1",
        "verify": "Public intake paths that were throttled before: (1) a vendor self-registers via /vendor-registration/public/:token and, logged in to the vendor portal as NOT_SUBMITTED, POST /vendor-portal/verification/submit succeeds (status moves to PENDING_REVIEW, read back); (2) POST /vendor-registration/agency/:token without required documents returns 400 missing-documents and writes nothing. The intake throttle allows 5 submits per IP per 15 min and is shared with other intake jobs: plan to stay under it. A 429 is block, not pass.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-registration/",
            "apps/api/src/vendor-portal/"
        ],
        "priority": 60,
        "lock": "intake"
    },
    {
        "id": "fixture:second-agency",
        "sheet": "API",
        "area": "agency-registrations",
        "title": "fixture:second-agency",
        "purpose": "Gap from run 20261127-39e1",
        "verify": "Through the app only: a second agency signs up via the public agency registration, the platform Owner approves it into a new workspace, and its Owner signs in and creates a client. Then prove cross-agency isolation: the first agency's Accounts/Owner get 404 for that client on GET /invoices/staffing/sites, preview, raise and draft; notification-events settings and email log of one agency are not visible or editable from the other. Also: an archived client gives 404 on the staffing routes, and with the invoices.requireApproval company setting on, a direct staffing raise is refused 409 (setting restored afterwards). The intake throttle allows 5 submits per IP per 15 min.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/agency-registrations/",
            "apps/api/src/notification-events/",
            "apps/api/src/invoices/",
            "apps/api/src/clients/"
        ],
        "priority": 60,
        "lock": "intake"
    },
    {
        "id": "api:vendor-portal:payouts-notices",
        "sheet": "API",
        "area": "vendor-portal",
        "title": "api:vendor-portal:payouts-notices",
        "purpose": "Gap from run 20261127-39e1",
        "verify": "With data built through the app: vendor-portal GET /payouts, /payouts/earnings, /payouts/:id/agreement, /requirements/jds.zip and /agreement/pdf return the vendor's own data (totals in paise match the DB; files non-empty with the right content type); another vendor gets 404 or empty. Job-open notices: trigger the producer in apps/api/src/vendor-broadcasts/vendor-portal-job-open-notices.service.ts (a non-priority vendor with a visibility window and a requirement published to vendors) so a vendor_job_open_notices row is created by the app, then GET /vendor-portal/job-open-notices lists it and POST /:id/seen marks it seen (read back).",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-portal/",
            "apps/api/src/vendor-broadcasts/",
            "apps/api/src/vendor-payouts/"
        ],
        "priority": 60,
        "lock": "vendor-portal"
    },
    {
        "id": "api:vendor-tickets:payout-scope",
        "sheet": "API",
        "area": "vendor-tickets",
        "title": "api:vendor-tickets:payout-scope",
        "purpose": "Gap from run 20261127-39e1",
        "verify": "A vendor raises a PAYOUT-kind ticket for its own payout (payout built through the app) and it succeeds; Accounts sees and can act on payout tickets per the guards; the Manager who manages the vendor sees and can review/resolve the ticket while a Manager who does not gets 404.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-tickets/",
            "apps/api/src/vendor-portal/"
        ],
        "priority": 60,
        "lock": "vendor-tickets"
    },
    {
        "id": "api:timesheets:billed",
        "sheet": "API",
        "area": "timesheets",
        "title": "api:timesheets:billed",
        "purpose": "Gap from run 20261127-39e1",
        "verify": "Reverse-approval on a client-approved timesheet whose month is billed by a live staffing invoice is refused 409 BILLED and writes nothing; after the invoice is voided/cancelled through the app (if the app allows it) the reverse-approval is allowed and read back.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/timesheets/",
            "apps/api/src/invoices/"
        ],
        "priority": 60,
        "lock": "timesheets"
    },
    {
        "id": "api:payroll-cycle-policy:scope-cap",
        "sheet": "API",
        "area": "payroll-cycle-policy",
        "title": "api:payroll-cycle-policy:scope-cap",
        "purpose": "Gap from run 20261127-39e1",
        "verify": "Scoped payroll cycle versions (department, group, person, as the DTO allows) are created and read back; GET /for-month resolves the most specific version for a person; the version cap returns 422 when exceeded (create versions through the API until it triggers).",
        "tool": "api",
        "code_paths": [
            "apps/api/src/payroll-cycle-policy/"
        ],
        "priority": 60,
        "lock": "payroll-cycle-policy"
    },
    {
        "id": "api:replacement-cases:recruiter-scope",
        "sheet": "API",
        "area": "replacement-cases",
        "title": "api:replacement-cases:recruiter-scope",
        "purpose": "Gap from run 20261127-39e1",
        "verify": "A Recruiter cannot read, link, cancel or remind on another recruiter's replacement case (404) and can on their own; a TL sees only their team's cases; each refusal writes nothing.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/replacement-cases/"
        ],
        "priority": 60,
        "lock": "replacement-cases"
    },
    {
        "id": "flow:invoice-place-of-supply",
        "sheet": "Flows",
        "area": "invoices",
        "title": "flow:invoice-place-of-supply",
        "purpose": "Gap from run 20261127-39e1",
        "verify": "Through the app: Accounts raises an invoice in the browser with the place of supply overridden to a different state than the client's; the tax split follows the override (IGST vs CGST/SGST) and the stored placeOfSupply matches; persists after reload.",
        "tool": "playwright",
        "code_paths": [
            "apps/api/src/invoices/",
            "apps/web/app/(app)/invoices/"
        ],
        "priority": 60,
        "lock": "invoices"
    },
    {
        "id": "api:vendor-tickets:accounts-resolve",
        "sheet": "API",
        "area": "vendor-tickets",
        "title": "api:vendor-tickets:accounts-resolve",
        "purpose": "Gap from run 20261127-64ea",
        "verify": "Accounts resolves a PAYOUT-kind ticket end to end (review then resolve, read back RESOLVED with change rows); the vendor-portal GET /vendor-portal/tickets list returns the vendor's tickets with no filter and with each status filter (OPEN, IN_REVIEW, RESOLVED and any other status the DTO allows), paginated, never another vendor's.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-tickets/",
            "apps/api/src/vendor-portal/"
        ],
        "priority": 60,
        "lock": "vendor-tickets"
    },
    {
        "id": "api:vendor-portal:earnings-buckets",
        "sheet": "API",
        "area": "vendor-portal",
        "title": "api:vendor-portal:earnings-buckets",
        "purpose": "Gap from run 20261127-64ea",
        "verify": "Through the app only: build vendor payouts so every bucket of GET /vendor-portal/payouts/earnings is non-zero (expected/due, held, overdue, paid, and received once the client invoice is paid: raise the client invoice and record the client payment through the app). Each bucket total in paise equals the matching DB sum for that vendor; another vendor sees zeros.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/vendor-portal/",
            "apps/api/src/vendor-payouts/",
            "apps/api/src/payments/"
        ],
        "priority": 60,
        "lock": "vendor-portal"
    },
    {
        "id": "route:staff:/candidates/applications",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates/applications",
        "purpose": "Page /candidates/applications",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/applications/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/candidates/new",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates/new",
        "purpose": "Page /candidates/new",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/new/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/candidates/not-interested",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates/not-interested",
        "purpose": "Page /candidates/not-interested",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/not-interested/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/candidates/partner-applications",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates/partner-applications",
        "purpose": "Page /candidates/partner-applications",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/partner-applications/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/candidates/selected",
        "sheet": "Staff app",
        "area": "candidates",
        "title": "/candidates/selected",
        "purpose": "Page /candidates/selected",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/selected/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/clients/prospects",
        "sheet": "Staff app",
        "area": "clients",
        "title": "/clients/prospects",
        "purpose": "Page /clients/prospects",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/clients/prospects/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/requirements/[id]/edit",
        "sheet": "Staff app",
        "area": "requirements",
        "title": "/requirements/[id]/edit",
        "purpose": "Page /requirements/[id]/edit",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/requirements/[id]/edit/"
        ],
        "priority": 50
    },
    {
        "id": "route:staff:/requirements/new",
        "sheet": "Staff app",
        "area": "requirements",
        "title": "/requirements/new",
        "purpose": "Page /requirements/new",
        "verify": "Opens for a permitted role with data limited to that role's scope; a role outside the NAV roles gets No access; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/requirements/new/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor/jobs",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor/jobs",
        "purpose": "Vendor portal page /vendor/jobs",
        "verify": "Opens for a signed-in vendor with only that vendor's data; a recruiter seat sees only what seats may; no session redirects to /vendor/login and a staff session cannot open it; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/(portal)/jobs/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor/notices",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor/notices",
        "purpose": "Vendor portal page /vendor/notices",
        "verify": "Opens for a signed-in vendor with only that vendor's data; a recruiter seat sees only what seats may; no session redirects to /vendor/login and a staff session cannot open it; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/(portal)/notices/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor/payouts",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor/payouts",
        "purpose": "Vendor portal page /vendor/payouts",
        "verify": "Opens for a signed-in vendor with only that vendor's data; a recruiter seat sees only what seats may; no session redirects to /vendor/login and a staff session cannot open it; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/(portal)/payouts/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor/profile",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor/profile",
        "purpose": "Vendor portal page /vendor/profile",
        "verify": "Opens for a signed-in vendor with only that vendor's data; a recruiter seat sees only what seats may; no session redirects to /vendor/login and a staff session cannot open it; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/(portal)/profile/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor/submissions",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor/submissions",
        "purpose": "Vendor portal page /vendor/submissions",
        "verify": "Opens for a signed-in vendor with only that vendor's data; a recruiter seat sees only what seats may; no session redirects to /vendor/login and a staff session cannot open it; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/(portal)/submissions/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor/submit",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor/submit",
        "purpose": "Vendor portal page /vendor/submit",
        "verify": "Opens for a signed-in vendor with only that vendor's data; a recruiter seat sees only what seats may; no session redirects to /vendor/login and a staff session cannot open it; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/(portal)/submit/"
        ],
        "priority": 50
    },
    {
        "id": "route:vendor:/vendor/support",
        "sheet": "Vendor portal",
        "area": "vendor",
        "title": "/vendor/support",
        "purpose": "Vendor portal page /vendor/support",
        "verify": "Opens for a signed-in vendor with only that vendor's data; a recruiter seat sees only what seats may; no session redirects to /vendor/login and a staff session cannot open it; the main action writes a row visible after reload",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/(portal)/support/"
        ],
        "priority": 50
    },
    {
        "id": "ui:roles-themes:candidates",
        "sheet": "Flows",
        "area": "candidates",
        "title": "ui:roles-themes:candidates",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "For every page listed: open it in the browser (not via API) as each role in its NAV roles (Owner, Manager, second Manager, TL, Recruiter, Accounts where allowed) and as one refused role; check each sees only its scoped rows; capture all four of light+375px, light+desktop, dark+375px, dark+desktop using the app's theme control (not by editing the html class); no horizontal overflow, no console errors, no 5xx. Pages: /candidates, /candidates/new, /candidates/applications, /candidates/partner-applications, /candidates/selected, /candidates/pipeline, /candidates/re-engage, /candidates/requests, /candidates/not-interested.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/"
        ],
        "priority": 60,
        "lock": "ui-candidates"
    },
    {
        "id": "ui:roles-themes:clients-reqs-dash",
        "sheet": "Flows",
        "area": "clients",
        "title": "ui:roles-themes:clients-reqs-dash",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "Pages: /clients, /clients/prospects, /clients/onboarding, /clients/renewals, /requirements, /requirements/new, /requirements/[id], /requirements/[id]/edit, /dashboard, /follow-ups (including its Replacements tab with data). (1) Each role in the page's NAV roles (Owner, Manager, second Manager, TL, Recruiter, Accounts) and one refused role opens each page in the real browser window (not an iframe): scoped rows match the API, refused role sees No access. (2) For each page save real screenshots as Owner (or a permitted role) in all four combos light+375, light+desktop, dark+375, dark+desktop, switching theme with the app's theme control; measure no horizontal overflow for every role in every combo. (3) /dashboard: every tile for every role equals the API value. No console errors and no 5xx. Page controls and writes are covered by other jobs and are NOT required here.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/clients/",
            "apps/web/app/(app)/requirements/",
            "apps/web/app/(app)/dashboard/",
            "apps/web/app/(app)/follow-ups/"
        ],
        "priority": 60,
        "lock": "ui-clients"
    },
    {
        "id": "ui:roles-themes:vendor",
        "sheet": "Flows",
        "area": "vendor",
        "title": "ui:roles-themes:vendor",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "For every vendor portal page (/vendor, /vendor/login, /vendor/jobs, /vendor/notices, /vendor/payouts, /vendor/profile, /vendor/submissions, /vendor/submit, /vendor/support): a session of every staff role (Owner, Manager, TL, Recruiter, Accounts) is refused in the browser; the vendor main login and a seat each see their allowed view; capture light+375, light+desktop, dark+375, dark+desktop via the theme control; no overflow, console errors or 5xx. Also: /vendor/login empty submit shows a validation message; /vendor shows non-empty own data for a vendor with records.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/"
        ],
        "priority": 60,
        "lock": "ui-vendor"
    },
    {
        "id": "flow:candidates-controls",
        "sheet": "Flows",
        "area": "candidates",
        "title": "flow:candidates-controls",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "In the browser: /candidates Import dialog end to end (file set on the input by script is fine) and every filter; /candidates/re-engage every filter (location, idle, experience, notice, contact); /candidates/new step 3 resume upload and parse with a text PDF; Manager and TL each add a candidate through the UI; /candidates/applications 'Make candidate and add to job' (convert-and-submit) and resume download of an application that has a resume; TL and Manager convert; /candidates/not-interested Owner reversal of a contact; /candidates/pipeline move to JOINED (set up joining confirmer/onboarding through the app) ; /candidates/requests approve a Joined request as the onboarding owner. Every write read back after reload.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/",
            "apps/api/src/candidates/",
            "apps/api/src/job-applications/"
        ],
        "priority": 60,
        "lock": "cand-controls"
    },
    {
        "id": "api:candidates:subroutes",
        "sheet": "API",
        "area": "candidates",
        "title": "api:candidates:subroutes",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "Every candidates sub-route: PATCH, archive, resume-parse (text PDF, fields extracted), resume upload/download (bytes match), notes, merge, history (what it records), re-engagement, candidate-fields; candidate import with vendorId and requirementId success, consent-column mapping, .xlsx upload, import.completed webhook emitted (check webhook delivery log); privacy review list non-empty for a candidate past the review window (find an app path to age or explain why impossible as a finding).",
        "tool": "api",
        "code_paths": [
            "apps/api/src/candidates/",
            "apps/api/src/candidate-import/",
            "apps/api/src/candidate-privacy/"
        ],
        "priority": 60,
        "lock": "candidates"
    },
    {
        "id": "api:clients:subroutes",
        "sheet": "API",
        "area": "clients",
        "title": "api:clients:subroutes",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "Every write route of the clients sub-controllers: agreements, contacts, documents, GST certificates, escalations, rate-escalations (schedule/propose/skip/end), fee-revisions incl. in-force with query, billing-minimum, site-billing, commercial-terms PUT, submission-fields PUT, covers, onboarding-owner PUT, approval by the manager who runs it, changes/fee-edits/commercial-edits history contents. Roles, scope 404, validation 400, 409s, DB read-back for each. In the browser: /clients filters, status combobox, pagination Next; /clients/renewals rate-escalation tab with data and its writes, and Renew with a PDF through the UI.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/clients/"
        ],
        "priority": 60,
        "lock": "clients"
    },
    {
        "id": "api:requirements:subroutes",
        "sheet": "API",
        "area": "requirements",
        "title": "api:requirements:subroutes",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "Every requirements sub-route: jd-file upload/download, commercial approve/reject, status-requests, replacement-days, covers, email-reminder (mail in /tmp/qa1128 sink log /tmp/qa1127-smtp/mail.log), payout-terms, vendor-publication, vendor-responses, pipeline, changes and commercial-changes history row contents. Roles, scope 404, validation 400, 409s, DB read-back for each.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/requirements/"
        ],
        "priority": 60,
        "lock": "requirements"
    },
    {
        "id": "flow:requirements-wizard",
        "sheet": "Flows",
        "area": "requirements",
        "title": "flow:requirements-wizard",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "In the browser: /requirements/new every control (add slab, JD file upload, fill from template, publish on website, status/priority/filled-rule dropdowns, review-step Edit links, discard-changes dialog, cancel/back) and an Owner save; client picker search reaches every client of a Manager with many clients; /requirements/[id]/edit all wizard steps 2-4 saved and the leave-guard dialog; /requirements/[id] stage chips and pagination; /requirements search. Each save read back after reload.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/requirements/"
        ],
        "priority": 60,
        "lock": "req-wizard"
    },
    {
        "id": "flow:submissions-gated",
        "sheet": "API",
        "area": "submissions",
        "title": "flow:submissions-gated",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "Built through the app: move to JOINED with a date (joining confirmer/onboarding owner set up), DROPPED with reason and rejectionReasonId, proceed-for-interview with interviewAt (interview row created), submission with prescreen answers and a knockout refusal; stage-change request Joined approval by the onboarding owner and Dropped approval success. Declare intent before the first write. Each side effect read back.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/submissions/",
            "apps/api/src/stage-requests/",
            "apps/api/src/prescreening/"
        ],
        "priority": 60,
        "lock": "submissions"
    },
    {
        "id": "flow:vendor-portal-depth",
        "sheet": "Flows",
        "area": "vendor",
        "title": "flow:vendor-portal-depth",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "Built through the app, checked in the browser: /vendor/jobs JD download for a job with a JD file, a job showing the client name when allowed, pagination past 20 jobs; payout-term happy path; /vendor/submissions put forward to an assigned requirement succeeds and pagination past one page; /vendor/notices jobs-now-open card and Mark as seen (turn on the head-start rule, restore after); /vendor/payouts signed agreement PDF download, liability, on-hold and dropped/replaced rows, pagination past 20; /vendor/support evidence download and a PAYOUT ticket; /vendor/profile agreement PDF download, identity edit while editable, a document-request response. Each write read back.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/",
            "apps/api/src/vendor-portal/"
        ],
        "priority": 60,
        "lock": "vendor-depth"
    },
    {
        "id": "flow:clients-prospects-depth",
        "sheet": "Flows",
        "area": "clients",
        "title": "flow:clients-prospects-depth",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "Owner UI on /clients/prospects including website form link creation (POST /client-inquiries/public-page/link), client inquiry routes PUT/DELETE /client-inquiry-routes/clients/:clientId, public /public/client-inquiries/:token GET and POST landing as an inquiry routed to the right owner, then the TL/Recruiter who owns the routed prospect PATCHes it and moves its stage; Manager add/edit dialogs at 375px. Reset the REFERRAL source route to its original owner if the API allows; report if it cannot be cleared.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/clients/prospects/",
            "apps/api/src/client-prospects/"
        ],
        "priority": 60,
        "lock": "prospects"
    },
    {
        "id": "api:public-intake-depth",
        "sheet": "API",
        "area": "job-applications",
        "title": "api:public-intake-depth",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "Public intake edges, run alone: job page per-IP throttle 429 with Retry-After; client-onboarding public throttle 429, upload size/type 400s and public submit validation 400s; storage-plan-full path for an application resume (resumeKept false) if the plan can be filled through the app, else explain. Restart is not allowed; budget calls so the 429 is the last step.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/job-applications/",
            "apps/api/src/client-onboarding/",
            "apps/api/src/client-prospects/"
        ],
        "priority": 60,
        "lock": "intake"
    },
    {
        "id": "api:misc-depth",
        "sheet": "API",
        "area": "pipeline-config",
        "title": "api:misc-depth",
        "purpose": "Gap from run 20261128-2f43",
        "verify": "pipeline-config cross-agency isolation with a live session of the second agency (find or create a second-agency user through the app; the platform Owner may reset that agency Owner's access if the app allows); a vendor session gets 401; /follow-ups Replacements tab with real replacement data and pagination past page 1 with 21+ follow-ups made through the app; GET /tasks/assignees and POST /tasks/:id/archive.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/pipeline-config/",
            "apps/api/src/follow-ups/",
            "apps/api/src/tasks/",
            "apps/api/src/dashboard/"
        ],
        "priority": 60,
        "lock": "misc"
    },
    {
        "id": "flow:candidates-controls-2",
        "sheet": "Flows",
        "area": "candidates",
        "title": "flow:candidates-controls-2",
        "purpose": "Gap from run 20261128-0617",
        "verify": "In the browser, built through the app: /candidates/applications 'Make candidate and add to job' (convert-and-submit) and plain convert as TL and as Manager, and resume download of an application that has a resume (bytes match); /candidates/not-interested Owner reversal of a contact (read back); /candidates/pipeline move a submission to JOINED with a date after setting up the joining confirmer / onboarding owner through the app; /candidates/requests approve a Joined request as the onboarding owner; /candidates every list filter through the UI controls (owner, client, vendor, status, source, gender, age, date) with counts matching the API; /candidates/re-engage every filter through the UI (use idle=0 or the lowest idle option so fixtures appear). Every write read back after reload.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/",
            "apps/api/src/job-applications/",
            "apps/api/src/submissions/",
            "apps/api/src/stage-requests/"
        ],
        "priority": 60,
        "lock": "cand-controls"
    },
    {
        "id": "flow:vendor-portal-depth-2",
        "sheet": "Flows",
        "area": "vendor",
        "title": "flow:vendor-portal-depth-2",
        "purpose": "Gap from run 20261128-0617",
        "verify": "Built through the app: a vendor payout that is due now is approved and paid by staff and shows as Paid on /vendor/payouts after reload; with only a staff session (vendor cookies cleared) every /vendor page redirects to /vendor/login, and with only a vendor session (staff cookies cleared) every staff page redirects to /login; /vendor/support Raise ticket with empty fields shows a visible validation message (fail if none); light+375 and dark+desktop screenshots of /vendor/jobs, /vendor/payouts, /vendor/support via the theme control.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(vendor)/",
            "apps/api/src/vendor-payouts/"
        ],
        "priority": 60,
        "lock": "vendor-depth"
    },
    {
        "id": "api:stage-requests:joined",
        "sheet": "API",
        "area": "stage-requests",
        "title": "api:stage-requests:joined",
        "purpose": "Gap from run 20261128-0617",
        "verify": "Built through the app: a TL and a Manager each create a JOINED stage-change request (with joining date, onboarding owner set to someone else); a non-onboarding-owner approval is 403; a Manager approving a request of a Recruiter (who always reports to a TL) is 403 by design; the onboarding owner or Owner approves the Joined request and the JOINED approval mail appears in /tmp/qa1127-smtp/mail.log. Each write read back.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/stage-requests/",
            "apps/api/src/submissions/"
        ],
        "priority": 60,
        "lock": "stage-requests"
    },
    {
        "id": "api:requirements:archived",
        "sheet": "API",
        "area": "requirements",
        "title": "api:requirements:archived",
        "purpose": "Gap from run 20261128-0617",
        "verify": "For an archived requirement (archived through the app), every sub-route (jd-file, commercial approve/reject, status-requests, replacement-days-requests, covers, email-reminder, payout-terms, vendor-publication, vendor-responses, pipeline, changes) returns the documented response (404 or 409 per code) and writes nothing; read back from the DB.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/requirements/"
        ],
        "priority": 60,
        "lock": "requirements"
    },
    {
        "id": "solo:intake-caps",
        "sheet": "API",
        "area": "job-applications",
        "title": "solo:intake-caps",
        "purpose": "Gap from run 20261128-0617",
        "verify": "Runs alone right after an API restart (fresh throttle). Hit each remaining public intake cap with Retry-After: client-onboarding upload hourly cap (40) and the 10-document cap; job page hourly submit cap (200) and upload cap (100); and in the browser submit the public client inquiry form (/public client-inquiries page from the website form link) once successfully and see it land as an inquiry. Budget requests so each cap is reached before the 15-min request cap.",
        "tool": "playwright",
        "code_paths": [
            "apps/api/src/client-onboarding/intake-throttle.ts",
            "apps/api/src/job-applications/",
            "apps/api/src/client-onboarding/",
            "apps/web/app/"
        ],
        "priority": 60,
        "lock": "solo"
    },
    {
        "id": "solo:mail-not-set-up",
        "sheet": "API",
        "area": "mail",
        "title": "solo:mail-not-set-up",
        "purpose": "Gap from run 20261128-0617",
        "verify": "Runs alone with the API restarted WITHOUT SMTP settings: every route that sends mail (requirements email-reminder, invoice email/remind, replacement-case email-reminder, and any other mail-sending route found by grep for MailService use in controllers/services) returns 409 'Email is not set up' (or its documented code) and writes nothing; out-of-scope callers still get 404, not 409 (T-2402 is the known case).",
        "tool": "api",
        "code_paths": [
            "apps/api/src/mail/",
            "apps/api/src/requirements/",
            "apps/api/src/invoices/",
            "apps/api/src/replacement-cases/"
        ],
        "priority": 60,
        "lock": "solo"
    },
    {
        "id": "solo:mail-send-fails",
        "sheet": "API",
        "area": "mail",
        "title": "solo:mail-send-fails",
        "purpose": "Gap from run 20261128-0617",
        "verify": "Runs alone with the API restarted with SMTP pointing at a closed port (127.0.0.1:2599): every route that sends mail directly (invoice email/remind, offer-letter email, requirements email-reminder, replacement-case email-reminder, client-onboarding invite with email) returns 502 (or the documented send-failure code) with a clear message, writes no 'sent' record, and records the failed attempt as the code intends (read back). Routes where mail is a side effect (stage approval to Selected/Joined, client-onboarding public submit and approve, vendor registration link drafts, agency registration) still succeed and the failure is logged, not surfaced as 5xx.",
        "tool": "api",
        "code_paths": [
            "apps/api/src/mail/",
            "apps/api/src/requirements/",
            "apps/api/src/invoices/"
        ],
        "priority": 60,
        "lock": "solo"
    },
    {
        "id": "flow:convert-and-submit",
        "sheet": "Flows",
        "area": "candidates",
        "title": "flow:convert-and-submit",
        "purpose": "Gap from run 20261128-d97d",
        "verify": "In the browser: as Owner switch the shared required-at-submission candidate field 'SUBR grade' (and any other required-at-submission field) to not required through the app, then 'Make candidate and add to job' (convert-and-submit) succeeds as TL and as Manager with read-back (candidate created, submission created, owner = converter); restore every field to its original required setting afterwards and confirm restored (DB read-back). Also confirm with the field required that the dialog shows no error (known bug) \u2014 record it in bugs.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/(app)/candidates/applications/",
            "apps/api/src/job-applications/",
            "apps/api/src/candidate-fields/"
        ],
        "priority": 60,
        "lock": "cand-controls"
    },
    {
        "id": "api:requirements:archived-vendor",
        "sheet": "API",
        "area": "requirements",
        "title": "api:requirements:archived-vendor",
        "purpose": "Gap from run 20261128-d97d",
        "verify": "A requirement with real vendor submissions and vendor responses (built through the app) is archived; then the vendor session cannot see it in the portal jobs list, cannot respond or submit to it (404/409 per code), and staff pipeline on it lists its submissions read-only; nothing is written by refused calls (DB read-back).",
        "tool": "api",
        "code_paths": [
            "apps/api/src/requirements/",
            "apps/api/src/vendor-portal/"
        ],
        "priority": 60,
        "lock": "requirements"
    },
    {
        "id": "solo:intake-browser",
        "sheet": "Flows",
        "area": "client-prospects",
        "title": "solo:intake-browser",
        "purpose": "Gap from run 20261128-2591",
        "verify": "Run while the API has no SMTP (restarted for solo:mail-not-set-up), right after the restart. In the browser: open the public client inquiry page from the website form link (create the link as Owner via /clients/prospects if needed), submit it once, and see it land as an inquiry/prospect routed to its owner (DB read-back). Then with a REAL apply link (create one through the app) push POST /public/jobs/:token/apply until the hourly submit cap returns 429 with Retry-After, counting requests from the start.",
        "tool": "playwright",
        "code_paths": [
            "apps/web/app/",
            "apps/api/src/client-prospects/",
            "apps/api/src/job-applications/"
        ],
        "priority": 60,
        "lock": "solo-intake"
    }
]
