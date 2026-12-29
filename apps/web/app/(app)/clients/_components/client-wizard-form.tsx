"use client";

import { Building2, ClipboardCheck, Handshake, IndianRupee, ReceiptText, ShieldCheck, Wallet, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { HelperPanel } from "@/components/patterns/helper-panel";
import { ReviewCards, type ReviewSection } from "@/components/patterns/review-cards";
import { stillWrong, WizardLayout, type WizardStep } from "@/components/patterns/wizard-layout";
import { ApiError } from "@/lib/api/errors";
import { clientFormProblems, clientFormSave, formText, withoutProblem } from "./client-body";
import { useClientFormFields } from "./client-form-fields";
import { tabOfField } from "./client-form-tabs";
import {
  CLIENT_WIZARD_STEP_LABEL,
  CLIENT_WIZARD_STEP_SUBTITLE,
  clientListHref,
  clientReviewMissing,
  clientReviewSections,
  clientStepOfField,
  clientStepValue,
  clientWizardSteps,
  firstClientStepWithFieldError,
  nativeProblem,
  type ClientWizardStep,
} from "./client-wizard";
import { useCreateClient, type Client } from "./queries";

const STEP_ICON: Record<ClientWizardStep, LucideIcon> = {
  company: Building2,
  recruitmentCommercials: IndianRupee,
  payrollCommercials: Wallet,
  replacementPolicy: ShieldCheck,
  paymentTerms: ReceiptText,
  billingTerms: Handshake,
  review: ClipboardCheck,
};

/**
 * Add client as a full-page wizard on `WizardLayout` (T-2447, D-22447, CH-16; the shape of `/vendors/new`): one step per
 * edit sheet tab that holds fields on create (the Client Type picks them), then Review. The fields and body are the edit
 * sheet's (`useClientFormFields`, `clientFormSave`); every step's inputs stay mounted (`hidden` when not current), so one
 * form holds the whole client. Continue checks the step: the inputs' own limits and the form's checks (fee, sourcing fee,
 * GSTIN, starting terms). An error goes as soon as its field is valid. Add client checks every step, then sends once; a
 * field the API refuses sends the wizard back to its step. `onDirty` tells the page that typed text would be lost;
 * `onBack` takes the back link and the breadcrumb link so the page can ask first.
 */
export function ClientWizardForm({
  breadcrumb,
  onCancel,
  onBack,
  onDirty,
  onSaved,
}: {
  /** The steps before "Add client", from `pageCrumbs`. */
  breadcrumb: readonly { label: string; href: string }[];
  onCancel: () => void;
  onBack?: (href: string) => void;
  onDirty?: (dirty: boolean) => void;
  onSaved: (client: Client) => void;
}) {
  const create = useCreateClient();
  const [problems, setProblems] = useState<Record<string, string>>({});
  const touch = () => onDirty?.(true);
  const { serviceType, blocks, choices, labels } = useClientFormFields(null, {
    errors: problems,
    onEdit: (field) => {
      touch();
      if (field) setProblems((shown) => withoutProblem(shown, field));
    },
  });
  const wizardSteps = clientWizardSteps(serviceType);
  const last = wizardSteps.length - 1;

  const [step, setStep] = useState(0);
  // The furthest step opened: the tabs open any step up to it, and the steps before it show as done.
  const [reached, setReached] = useState(0);
  const [review, setReview] = useState<{ sections: ReviewSection[]; missing: string[] } | null>(null);
  // The tabs' chosen-value lines, refreshed whenever a step is left.
  const [values, setValues] = useState<(string | null)[]>([]);
  // Set once the client is saved: the button stays disabled until the page has left, so a second click cannot post twice.
  const [leaving, setLeaving] = useState(false);
  const submitting = useRef(false);
  const pending = create.isPending || leaving;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // A step change moves focus to its heading so a screen reader announces it; a refused step puts it on the first bad input.
  const moved = useRef(false);
  const [refusals, setRefusals] = useState(0);
  const refusalHandled = useRef(0);
  useEffect(() => {
    if (moved.current && refusalHandled.current === refusals) headingRef.current?.focus();
    moved.current = true;
  }, [step, refusals]);
  useEffect(() => {
    if (refusals === refusalHandled.current) return;
    refusalHandled.current = refusals;
    const invalid = [...(formRef.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? [])];
    invalid.find((el) => !el.closest("[hidden]"))?.focus();
  }, [refusals]);

  /** What is wrong on step `index`: the inputs' own limits there, and the form's checks of the fields it shows. */
  const stepProblems = (form: HTMLFormElement, index: number): Record<string, string> => {
    const found: Record<string, string> = {};
    const section = form.querySelector(`[data-client-step="${wizardSteps[index] ?? ""}"]`);
    for (const el of section?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[name], textarea[name]") ?? []) {
      const problem = nativeProblem({ name: el.name, validity: el.validity, min: "min" in el ? el.min : "", max: "max" in el ? el.max : "", maxLength: el.maxLength });
      if (problem && found[el.name] === undefined) found[el.name] = problem;
    }
    for (const [field, message] of Object.entries(clientFormProblems(formText(form), choices()))) {
      if (clientStepOfField(field, serviceType) === index) found[field] = message;
    }
    return found;
  };

  /** Every field step's problems at once, for the review. */
  const allProblems = (form: HTMLFormElement) => Object.assign({}, ...wizardSteps.slice(0, -1).map((_, index) => stepProblems(form, index))) as Record<string, string>;

  const goTo = (next: number) => {
    setProblems({});
    if (formRef.current) {
      const sections = clientReviewSections(formText(formRef.current), choices(), labels);
      setValues(wizardSteps.map((_, index) => clientStepValue(index, sections)));
      // The review reads the form as it is now; Edit on a card goes back to that step.
      if (next === last) setReview({ sections, missing: clientReviewMissing(allProblems(formRef.current), serviceType) });
    }
    setStep(next);
    setReached((r) => Math.max(r, next));
  };

  /** Any edit: the form is dirty, and an error on screen goes once its field is valid (T-2395). */
  const onEdit = (event: React.FormEvent<HTMLFormElement>) => {
    touch();
    if (Object.keys(problems).length === 0) return;
    const now = stepProblems(event.currentTarget, step);
    setProblems((shown) => stillWrong(shown, now));
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || submitting.current) return;
    const form = event.currentTarget;
    // Enter or Continue on a step before the last: check the step, then move on; nothing is sent yet.
    if (step < last) {
      const found = stepProblems(form, step);
      if (Object.keys(found).length > 0) {
        setProblems(found);
        setRefusals((n) => n + 1);
        return;
      }
      goTo(step + 1);
      return;
    }
    // Add client checks every step first: the tabs open Review without Continue's checks.
    for (let index = 0; index < last; index += 1) {
      const found = stepProblems(form, index);
      if (Object.keys(found).length > 0) {
        setProblems(found);
        setStep(index);
        setRefusals((n) => n + 1);
        return;
      }
    }
    const result = clientFormSave(formText(form), choices());
    if (!result.ok) return;
    const onSuccess = (saved: Client) => {
      setLeaving(true);
      onDirty?.(false);
      toast.success(`${saved.name} added.`);
      onSaved(saved);
    };
    // The API checks everything again; a refused field sends the wizard back to the step that shows it.
    const onError = (error: Error) => {
      submitting.current = false;
      const refused = error instanceof ApiError ? firstClientStepWithFieldError(error.fields, serviceType) : null;
      if (refused !== null) {
        setStep(refused);
        setRefusals((n) => n + 1);
      }
    };
    submitting.current = true;
    create.mutate(result.body, { onSuccess, onError });
  };

  const steps: WizardStep[] = wizardSteps.map((key, index) => ({
    key,
    label: CLIENT_WIZARD_STEP_LABEL[key],
    subtitle: CLIENT_WIZARD_STEP_SUBTITLE[key],
    icon: STEP_ICON[key],
    value: values[index] ?? null,
  }));
  const reachedNow = Math.min(reached, last);
  const isDone = (index: number) => index < reachedNow && index !== step && index < last;
  const section = "grid grid-cols-[minmax(0,1fr)] gap-4";

  return (
    <Form ref={formRef} error={create.error} noValidate onInput={onEdit} onSubmit={onSubmit}>
      <WizardLayout
        breadcrumb={[...breadcrumb, { label: "Add client" }]}
        title="Add client"
        subtitle="A company you recruit for or run payroll staffing for. Only the name is required."
        back={{ label: "Back to clients", href: clientListHref() }}
        onBack={onBack}
        steps={steps}
        current={step}
        done={isDone}
        onSelect={goTo}
        reachable={(index) => index <= reachedNow}
        headingRef={headingRef}
        progressId="client-wizard-progress"
        onCancel={onCancel}
        onPrevious={() => goTo(step - 1)}
        continueLabel={step === last - 1 ? "Continue to review" : "Continue"}
        finalLabel="Add client"
        pending={pending}
        panel={
          <HelperPanel
            icon={Building2}
            title="A new client"
            line="A company you recruit for or run payroll staffing for."
            steps={steps}
            current={step}
            done={isDone}
            tips={[
              "Only the client name is required. You can fill in the rest later.",
              "The client type picks the steps: recruitment, payroll staffing or both.",
              "Contacts, agreements and documents open on the client once it is added.",
            ]}
          />
        }
      >
        {wizardSteps.slice(0, -1).map((key, index) => (
          <section key={key} hidden={step !== index} data-client-step={key} className={section}>
            {blocks.filter(([field, node]) => node && tabOfField(field, serviceType) === key).map(([, node]) => node)}
          </section>
        ))}
        <section hidden={step !== last} className={section}>
          {review && (
            <ReviewCards
              sections={review.sections}
              missing={review.missing}
              onEdit={goTo}
              next={{ text: "The client starts on hold. It turns active once a Manager or the Owner approves it.", time: "Add contacts, agreements and documents from the client next." }}
            />
          )}
          <FormErrorNote />
        </section>
      </WizardLayout>
    </Form>
  );
}
