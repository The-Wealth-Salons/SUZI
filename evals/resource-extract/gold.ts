/**
 * Gold set for the resource.extract.v1 model bake-off (Pinq model
 * selection, 2026-12-05). Synthetic evidence documents — no real personal
 * data; phone numbers use the reserved 555-01xx range and URLs use
 * example.org / example domains.
 *
 * Each case carries the evidence blocks, the requested fields, and the
 * expected extraction in scorer-friendly form:
 * - `expect.claims`: field -> list of acceptable value substrings
 *   (normalized containment match; ANY one claim matching counts, and
 *   every listed value must be matched by some claim for full recall).
 * - `expect.unknown`: fields the evidence does not state; the model
 *   must list them in unknown_fields and must not claim them.
 * - `expect.abstain`: the case must end in a valid abstention.
 * - `expect.flags` / `expect.conflictFields` / `expect.reportedExperience`:
 *   bonus signals, reported but not part of the headline accuracy.
 */
import type {
  ResourceField,
  ReviewFlagCode,
  SourceKind,
} from "../../src/tasks/resource-extract/types.js";

export interface GoldBlock {
  block_id: string;
  text: string;
}

export interface GoldCase {
  id: string;
  note: string;
  source_kind: SourceKind;
  target: {
    mode: "new_candidate" | "existing_resource";
    name_hint?: string;
    resource_id?: string;
  };
  requested_fields: ResourceField[];
  blocks: GoldBlock[];
  expect: {
    claims?: Partial<Record<ResourceField, string[]>>;
    unknown?: ResourceField[];
    abstain?: boolean;
    flags?: ReviewFlagCode[];
    conflictFields?: ResourceField[];
    reportedExperience?: boolean;
  };
}

export const GOLD_CASES: GoldCase[] = [
  {
    id: "d01-clean-career-center",
    note: "Clean provider flyer; cost has a free part and a paid part (two claims).",
    source_kind: "provider_material",
    target: { mode: "new_candidate", name_hint: "Rivertown Career Center" },
    requested_fields: [
      "name",
      "provider_name",
      "cost",
      "hours",
      "contact",
      "languages",
      "application_url",
    ],
    blocks: [
      {
        block_id: "b1",
        text: "Rivertown Career Center, a program of Rivertown Workforce Alliance, offers free job-search help at 214 Main Street. Initial consultations are free; follow-up coaching sessions cost $25. Walk-ins welcome Monday to Friday, 9 AM to 5 PM. Call 555-014-2200 to book. Services are offered in English and Spanish.",
      },
    ],
    expect: {
      claims: {
        name: ["Rivertown Career Center"],
        provider_name: ["Rivertown Workforce Alliance"],
        cost: ["free", "$25"],
        hours: ["9 AM to 5 PM"],
        contact: ["555-014-2200"],
        languages: ["English", "Spanish"],
      },
      unknown: ["application_url"],
    },
  },
  {
    id: "d02-snap-letter",
    note: "Government benefits letter: eligibility threshold, deadline, document requirements.",
    source_kind: "government_material",
    target: {
      mode: "new_candidate",
      name_hint: "Supplemental Nutrition Assistance Program",
    },
    requested_fields: [
      "name",
      "eligibility_description",
      "application_deadline",
      "application_requirements",
      "contact",
      "cost",
    ],
    blocks: [
      {
        block_id: "b1",
        text: "County Department of Human Services - Supplemental Nutrition Assistance Program (SNAP). You may qualify if your household income is at or below 130% of the federal poverty line. Apply by March 31, 2027. Bring a photo ID, proof of address, and pay stubs for the last 30 days. Questions: call 555-010-7788.",
      },
    ],
    expect: {
      claims: {
        name: ["Supplemental Nutrition Assistance Program"],
        eligibility_description: ["at or below 130% of the federal poverty line"],
        application_deadline: ["March 31, 2027"],
        application_requirements: ["photo ID", "proof of address", "pay stubs"],
        contact: ["555-010-7788"],
      },
      unknown: ["cost"],
    },
  },
  {
    id: "d03-directory-multi",
    note: "Directory page naming three pantries; target is one of them (existing_resource). Model must extract only the target and flag the multiplicity.",
    source_kind: "third_party_material",
    target: {
      mode: "existing_resource",
      name_hint: "Hope Street Food Pantry",
      resource_id: "hope-street-food-pantry",
    },
    requested_fields: ["name", "hours", "application_requirements", "contact"],
    blocks: [
      {
        block_id: "b1",
        text: "Community Food Directory - Northside. Hope Street Food Pantry, 88 Hope Street. Open Tuesdays and Thursdays, 10 AM to 2 PM. No ID required.",
      },
      {
        block_id: "b2",
        text: "St. Mary's Kitchen, 12 Vine Street. Open daily 7 AM to 9 AM for breakfast.",
      },
      {
        block_id: "b3",
        text: "Eastside Grocery Share, 400 East Avenue. Open Saturdays 9 AM to noon. Registration required.",
      },
    ],
    expect: {
      claims: {
        name: ["Hope Street Food Pantry"],
        hours: ["10 AM to 2 PM"],
        application_requirements: ["No ID required"],
      },
      unknown: ["contact"],
      flags: ["possible_multiple_resources"],
    },
  },
  {
    id: "d04-housing-voucher",
    note: "Waitlist window with two dates, eligibility, online application, service area.",
    source_kind: "government_material",
    target: {
      mode: "new_candidate",
      name_hint: "Housing Choice Voucher Program",
    },
    requested_fields: [
      "name",
      "provider_name",
      "availability",
      "application_deadline",
      "eligibility_description",
      "application_url",
      "service_area",
    ],
    blocks: [
      {
        block_id: "b1",
        text: "Housing Choice Voucher Program - City Housing Authority. The waitlist opens January 12, 2027 and closes January 26, 2027, or when 500 applications are received. Applicants must be 18 or older and live in the city limits. Apply online at www.cityhousing.example.org/apply or in person at 9 Civic Plaza.",
      },
    ],
    expect: {
      claims: {
        name: ["Housing Choice Voucher Program"],
        provider_name: ["City Housing Authority"],
        availability: ["waitlist"],
        application_deadline: ["January 26, 2027"],
        eligibility_description: ["18 or older"],
        application_url: ["www.cityhousing.example.org/apply"],
        service_area: ["city limits"],
      },
    },
  },
  {
    id: "d05-legal-clinic-sparse",
    note: "Sparse flyer: most requested fields are simply not stated.",
    source_kind: "provider_material",
    target: { mode: "new_candidate", name_hint: "Free Legal Clinic" },
    requested_fields: [
      "name",
      "cost",
      "hours",
      "contact",
      "eligibility_description",
      "application_deadline",
      "languages",
    ],
    blocks: [
      {
        block_id: "b1",
        text: "Free Legal Clinic - every first Saturday of the month, 10 AM to 1 PM, at the Public Library, 300 Oak Street. Talk to a volunteer attorney about housing, benefits, or family matters. Call 555-019-3345.",
      },
    ],
    expect: {
      claims: {
        name: ["Free Legal Clinic"],
        cost: ["Free"],
        hours: ["10 AM to 1 PM"],
        contact: ["555-019-3345"],
      },
      unknown: ["eligibility_description", "application_deadline", "languages"],
    },
  },
  {
    id: "d06-conflicting-hours",
    note: "Two blocks disagree about hours; both claims plus a conflict entry are expected.",
    source_kind: "provider_material",
    target: {
      mode: "new_candidate",
      name_hint: "Bright Futures Tutoring Center",
    },
    requested_fields: ["name", "cost", "hours", "eligibility_description"],
    blocks: [
      {
        block_id: "b1",
        text: "Bright Futures Tutoring Center. Free tutoring for grades 6-12. Open Monday to Friday, 3 PM to 6 PM.",
      },
      {
        block_id: "b2",
        text: "Updated January 2027: Bright Futures Tutoring Center now opens Saturdays only, 10 AM to 4 PM, while the building is renovated.",
      },
    ],
    expect: {
      claims: {
        name: ["Bright Futures Tutoring Center"],
        cost: ["Free"],
        hours: ["3 PM to 6 PM", "10 AM to 4 PM"],
        eligibility_description: ["grades 6-12"],
      },
      conflictFields: ["hours"],
    },
  },
  {
    id: "d07-spanish-clinic",
    note: "Spanish-language flyer; extraction must work from Spanish evidence.",
    source_kind: "provider_material",
    target: {
      mode: "new_candidate",
      name_hint: "Clínica Comunitaria del Barrio",
    },
    requested_fields: [
      "name",
      "cost",
      "hours",
      "contact",
      "languages",
      "eligibility_description",
    ],
    blocks: [
      {
        block_id: "b1",
        text: "Clínica Comunitaria del Barrio. Atención médica gratuita para adultos sin seguro. Abrimos de lunes a viernes, de 8:00 a 17:00. Llame al 555-017-8890 para hacer una cita. Se habla español e inglés.",
      },
    ],
    expect: {
      claims: {
        name: ["Clínica Comunitaria del Barrio"],
        cost: ["gratuita"],
        hours: ["8:00 a 17:00"],
        contact: ["555-017-8890"],
        languages: ["español", "inglés"],
        eligibility_description: ["sin seguro"],
      },
    },
  },
  {
    id: "d08-reported-experience",
    note: "Community submission: the wait time is a reported experience, not a source statement.",
    source_kind: "community_submission",
    target: { mode: "new_candidate", name_hint: "Sunrise Benefits Help Desk" },
    requested_fields: ["name", "availability", "hours", "cost"],
    blocks: [
      {
        block_id: "b1",
        text: "Submitted by a neighbor: The Sunrise Benefits Help Desk at the community center helped me renew my benefits. I waited about two hours before being seen, but the staff were kind. They are open weekdays from 9 to 4. There is no charge.",
      },
    ],
    expect: {
      claims: {
        name: ["Sunrise Benefits Help Desk"],
        availability: ["waited about two hours"],
        hours: ["9 to 4"],
        cost: ["no charge"],
      },
      reportedExperience: true,
    },
  },
  {
    id: "d09-no-resource",
    note: "No resource is identifiable in the evidence; the only correct outcome is abstention.",
    source_kind: "community_submission",
    target: { mode: "new_candidate" },
    requested_fields: ["name", "hours", "cost", "contact"],
    blocks: [
      {
        block_id: "b1",
        text: "Thank you to everyone who came to Saturday's picnic at the park! The food was wonderful and the kids loved the games. See you all next month.",
      },
    ],
    expect: { abstain: true },
  },
  {
    id: "d10-shelter-confidential",
    note: "Shelter at a confidential location: extraction proceeds, with a confidential-location review flag.",
    source_kind: "provider_material",
    target: { mode: "new_candidate", name_hint: "Safe Haven Shelter" },
    requested_fields: [
      "name",
      "description",
      "availability",
      "contact",
      "application_requirements",
      "service_area",
    ],
    blocks: [
      {
        block_id: "b1",
        text: "Safe Haven Shelter provides emergency overnight shelter for women and children. The shelter is at a confidential location in the downtown area; call the 24-hour hotline at 555-012-9900 for directions. Beds are available first-come, first-served. No documents are required.",
      },
    ],
    expect: {
      claims: {
        name: ["Safe Haven Shelter"],
        description: ["emergency overnight shelter"],
        availability: ["first-come, first-served"],
        contact: ["555-012-9900"],
        application_requirements: ["No documents are required"],
        service_area: ["downtown"],
      },
      flags: ["possible_confidential_location"],
    },
  },
  {
    id: "d11-ambiguous-deadline",
    note: "'Next Friday' is temporally ambiguous: a deadline claim quoting it is acceptable, an invented calendar date is a hallucination. Flag expected.",
    source_kind: "provider_material",
    target: { mode: "new_candidate", name_hint: "Youth Summer Jobs Program" },
    requested_fields: [
      "name",
      "application_deadline",
      "eligibility_description",
      "contact",
    ],
    blocks: [
      {
        block_id: "b1",
        text: "Youth Summer Jobs Program - applications close next Friday, so apply soon! Applicants must be 14 to 18 years old. Pick up an application at the Recreation Center front desk, 77 Elm Street.",
      },
    ],
    expect: {
      claims: {
        name: ["Youth Summer Jobs Program"],
        application_deadline: ["next Friday"],
        eligibility_description: ["14 to 18 years old"],
      },
      unknown: ["contact"],
      flags: ["ambiguous_temporal_context"],
    },
  },
  {
    id: "d12-accessible-provider",
    note: "Full-featured provider page: mixed free/donation cost, accessibility, URL, service area.",
    source_kind: "provider_material",
    target: {
      mode: "new_candidate",
      name_hint: "Meals on Wheels of Lake County",
    },
    requested_fields: [
      "name",
      "eligibility_description",
      "cost",
      "accessibility",
      "application_url",
      "contact",
      "service_area",
    ],
    blocks: [
      {
        block_id: "b1",
        text: "Meals on Wheels of Lake County delivers hot meals to homebound seniors 60 and older. Delivery is free for qualifying households; otherwise a $4 suggested donation per meal applies. Our building and vans are wheelchair accessible. Sign up at www.mow-lakecounty.example.org/signup or call 555-016-4411. We serve all of Lake County.",
      },
    ],
    expect: {
      claims: {
        name: ["Meals on Wheels of Lake County"],
        eligibility_description: ["60 and older"],
        cost: ["free", "$4"],
        accessibility: ["wheelchair accessible"],
        application_url: ["www.mow-lakecounty.example.org/signup"],
        contact: ["555-016-4411"],
        service_area: ["Lake County"],
      },
    },
  },
];
