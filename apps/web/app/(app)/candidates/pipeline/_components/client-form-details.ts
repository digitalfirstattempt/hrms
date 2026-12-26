import { CLIENT_FORM_DETAIL_LABEL, type ClientFormDetail } from "@fa/shared";
import type { components } from "@/lib/api/schema";
import { experienceToMonths } from "../../_components/format";

/** What is typed for the candidate's own details of the client form (T-2540); experience is two inputs. */
export type DetailInputs = Partial<Record<"email" | "education" | "years" | "months" | "dateOfBirth", string>>;

type DetailBody = Pick<components["schemas"]["UpdateCandidateDto"], "email" | "education" | "experienceMonths" | "dateOfBirth">;

/**
 * The details the candidate lacks, from what is typed, with one sentence per detail that is empty or wrong. Every one is
 * needed: the client form is not filled without it (D-22533). The API checks each again.
 */
export function detailInputsBody(
  missing: readonly ClientFormDetail[],
  inputs: DetailInputs,
  today: string,
): { body: DetailBody; errors: Partial<Record<ClientFormDetail, string>> } {
  const body: DetailBody = {};
  const errors: Partial<Record<ClientFormDetail, string>> = {};
  for (const detail of missing) {
    if (detail === "experienceMonths") {
      const months = experienceToMonths(inputs.years ?? "", inputs.months ?? "");
      if (months === undefined) errors[detail] = "Enter whole years and months, up to 50 years.";
      else if (months === null) errors[detail] = "Enter the experience, 0 for a fresher.";
      else body.experienceMonths = months;
      continue;
    }
    const text = (inputs[detail] ?? "").trim();
    if (text === "") errors[detail] = `Enter the ${CLIENT_FORM_DETAIL_LABEL[detail]}.`;
    else if (detail === "email" && !/^\S+@\S+\.\S+$/.test(text)) errors[detail] = "Enter a valid email address.";
    else if (detail === "dateOfBirth" && text > today) errors[detail] = "The date of birth cannot be in the future.";
    else body[detail] = text;
  }
  return { body, errors };
}
