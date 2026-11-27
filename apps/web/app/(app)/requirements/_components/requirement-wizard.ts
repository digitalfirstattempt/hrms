import {
  canSeeRequirementFee,
  isOwner,
  type RequirementFilledRule,
  type RequirementGender,
  type RequirementPriority,
  type RequirementSalaryBasis,
  type RequirementStatus,
  type Role,
} from "@fa/shared";
import { rupeeInputToPaise } from "@/lib/money";
import { jdBodyOfText, slabsOfRows, type JdText, type SlabRow } from "./jd-fields";
import type { CreateRequirementBody } from "./queries";

/** Largest openings the API takes (`MAX_OPENINGS` in the requirement DTO). */
export const MAX_OPENINGS = 1000;

/**
 * The steps of the requirement form (T-2374, spec R-6, D-22374). `fields` are the API properties (and the form's own
 * check keys: `reason`, `jdFile`) each step shows; every field of the form sits in exactly one step.
 */
export const REQUIREMENT_WIZARD_STEPS = [
  {
    key: "role",
    label: "Client & role",
    fields: ["clientId", "title", "openings", "location", "status", "reason", "priority", "filledRule", "autoReopen"],
  },
  {
    key: "profile",
    label: "Candidate profile",
    fields: [
      "experienceMinYears",
      "experienceMaxYears",
      "salaryMinPaise",
      "salaryMaxPaise",
      "salaryBasis",
      "qualification",
      "industry",
      "ageMin",
      "ageMax",
      "gender",
      "description",
      "jdFile",
    ],
  },
  {
    key: "commercials",
    label: "Commercials & sharing",
    fields: ["feePaise", "feePercentBp", "replacementDays", "feeCtcBasis", "paymentTermsDays", "feeSlabs", "showClientName", "publishOnWebsite"],
  },
] as const;

export const LAST_REQUIREMENT_STEP = REQUIREMENT_WIZARD_STEPS.length - 1;

/** The step that shows `name` (an API property or a check key; `feeSlabs.0.flatPaise` is the slabs' step), or `null`. */
export function stepOfField(name: string): number | null {
  const property = name.split(".")[0] ?? name;
  const at = REQUIREMENT_WIZARD_STEPS.findIndex((step) => (step.fields as readonly string[]).includes(property));
  return at < 0 ? null : at;
}

/** The first step holding one of `names` (problem keys, or the `fields` of an `ApiError`), or `null` when none does. */
export function firstStepOf(names: Iterable<string>): number | null {
  const steps = [...names].map(stepOfField).filter((step): step is number => step !== null);
  return steps.length === 0 ? null : Math.min(...steps);
}

/** Only the problems that belong to step `step`. */
export function stepProblems(step: number, problems: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(problems).filter(([name]) => stepOfField(name) === step));
}

/** `problems` with `name` set to `problem`, or without it when `problem` is `null` (a field fixed while typing). */
export function withProblem(problems: Readonly<Record<string, string>>, name: string, problem: string | null): Record<string, string> {
  const rest = Object.fromEntries(Object.entries(problems).filter(([key]) => key !== name));
  return problem === null ? rest : { ...rest, [name]: problem };
}

/** "Confidential client" is the switch (on = name hidden); the API keeps `showClientName`, its inverse (spec R4). */
export const confidentialOf = (showClientName: boolean) => !showClientName;
export const showClientNameOf = (confidential: boolean) => !confidential;

/** The body the form sends, without `clientId` (the add form puts it in front). */
export type RequirementFields = Omit<CreateRequirementBody, "clientId">;

/** Everything the form holds when it is checked. `text` reads an input by name; the rest are the controlled choices. */
export type RequirementFormInput = {
  /** The requirement being edited (its status now), or `null` when adding. */
  editing: { status: RequirementStatus } | null;
  clientId: string | null;
  text: (name: string) => string;
  status: RequirementStatus;
  priority: RequirementPriority;
  filledRule: RequirementFilledRule;
  autoReopen: boolean;
  gender: RequirementGender;
  salaryBasis: RequirementSalaryBasis;
  confidential: boolean;
  feeCtcBasis: RequirementSalaryBasis | null;
  slabRows: readonly SlabRow[];
  publish: boolean;
  description: string;
  /** A Manager moving it On hold or Closed sends a request with a reason instead (T-1734). */
  requesting: boolean;
  reason: string;
  jdFileProblem: string | null;
  withCommercials: boolean;
  canPublish: boolean;
};

/**
 * The whole form checked: a sentence per field that is wrong (keyed as `stepOfField` reads them), or the request
 * body. The body is the one the single-sheet form sent before T-2374; the API checks everything again.
 */
export function readRequirementForm(input: RequirementFormInput): { problems: Record<string, string> } | { fields: RequirementFields } {
  const { text } = input;
  const problems: Record<string, string> = {};
  if (input.editing === null && input.clientId === null) problems.clientId = "Choose a client.";
  const title = text("title").trim();
  if (title === "") problems.title = "Enter the job title.";
  const openings = text("openings").trim();
  if (!/^\d+$/.test(openings) || Number(openings) < 1 || Number(openings) > MAX_OPENINGS) problems.openings = `Enter openings from 1 to ${MAX_OPENINGS}.`;
  if (input.requesting && input.reason.trim() === "") problems.reason = "Give a reason for the request.";
  const feePaise = rupeeInputToPaise(text("fee").trim());
  if (feePaise === undefined) problems.feePaise = "Enter the fee in rupees, like 25000 or 25000.50.";
  const jdText: JdText = {
    experienceMinYears: text("experienceMinYears").trim(),
    experienceMaxYears: text("experienceMaxYears").trim(),
    salaryMinPaise: text("salaryMin").trim(),
    salaryMaxPaise: text("salaryMax").trim(),
    qualification: text("qualification").trim(),
    ageMin: text("ageMin").trim(),
    ageMax: text("ageMax").trim(),
    industry: text("industry").trim(),
    feePercentBp: text("feePercent").trim(),
    replacementDays: text("replacementDays").trim(),
    paymentTermsDays: text("paymentTermsDays").trim(),
  };
  const jd = jdBodyOfText(jdText, input.withCommercials, input.editing === null);
  if ("errors" in jd) Object.assign(problems, jd.errors);
  const slabs = input.withCommercials ? slabsOfRows(input.slabRows) : null;
  if (typeof slabs === "string") problems.feeSlabs = slabs;
  if (input.jdFileProblem) problems.jdFile = input.jdFileProblem;
  if (Object.keys(problems).length > 0 || "errors" in jd || feePaise === undefined || typeof slabs === "string") return { problems };

  return {
    fields: {
      title,
      openings: Number(openings),
      status: input.requesting && input.editing ? input.editing.status : input.status,
      priority: input.priority,
      filledRule: input.filledRule,
      autoReopen: input.autoReopen,
      location: text("location").trim() || null,
      description: input.description.trim() || null,
      feePaise,
      ...jd.body,
      ...(input.withCommercials && { feeCtcBasis: input.feeCtcBasis, feeSlabs: slabs }),
      gender: input.gender,
      salaryBasis: input.salaryBasis,
      showClientName: showClientNameOf(input.confidential),
      ...(input.canPublish && { publishOnWebsite: input.publish }),
    },
  };
}

/** The helper panel's "Good to know" lines for `role`: the fee rule only for the roles that see fees (D-022). */
export function requirementHints(role: Role): string[] {
  const hints: string[] = [];
  if (canSeeRequirementFee(role)) {
    hints.push(
      isOwner(role)
        ? "The client's fee is the default. A fee for this job alone applies at once when you set it."
        : "The client's fee is the default. A fee for this job alone needs the Owner's approval.",
    );
    hints.push("Recruiters and vendors never see the client fee.");
  }
  hints.push('A confidential client shows as "Confidential client" to vendors and on the website.');
  return hints;
}
