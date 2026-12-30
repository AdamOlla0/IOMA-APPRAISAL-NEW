import { SystemRole, User, Competency, BehaviouralCompetency, RatingScale, Appraisal, ScoringWeights } from './types';
import { DEFAULT_ITEM_RATING_LABELS, DEFAULT_SECTION_WEIGHTS } from './formTemplate';

export let CREDENTIAL_STORE: Record<string, any> = {};

export let ALL_USERS: User[] = [];

export function updateDataStore(newUsers: Record<string, any>) {
  CREDENTIAL_STORE = { ...CREDENTIAL_STORE, ...newUsers };
  ALL_USERS = Object.entries(CREDENTIAL_STORE).map(([id, u]) => ({
    id, 
    name: u.name, 
    systemRole: u.systemRole as SystemRole, 
    department: u.department,
    jobRole: u.jobRole, 
    supervisorId: u.supervisorId, 
    hodId: u.hodId,
    directReports: u.directReports, 
    departmentScope: u.departmentScope,
  }));
}

export const JOB_ROLES: Record<string, { label: string; department: string; sections: any[] }> = {
  "treasury-manager": { label:"Treasury Manager", department:"Finance", sections: [
    {
      id: "sec1",
      title: "Core Financial Functions",
      competencies: [
        {id:"t1",name:"Cash Management",desc:"Manage cash flows, pooling and forecasting"},
        {id:"t2",name:"Funding & Financing",desc:"Knowledge of funding options and credit facilities"},
        {id:"t3",name:"Accounting & Financial Reporting",desc:"Accounting principles & financial statements"},
        {id:"t4",name:"Financial Planning & Analysis",desc:"Budgeting and financial forecasting"},
      ]
    },
    {
      id: "sec2",
      title: "Strategic & Relationship",
      competencies: [
        {id:"t5",name:"Bank Relationship Management",desc:"Managing relationships with banks & financial institutions"},
        {id:"t6",name:"Compliance & Regulatory",desc:"Knowledge of compliance and regulatory requirements"},
        {id:"t7",name:"Accounting Software",desc:"Proficiency in accounting software tools"},
        {id:"t8",name:"Time Management",desc:"Effective management of time and priorities"},
      ]
    }
  ]},
  "accounts-payable": { label:"Accounts Payable", department:"Finance", sections: [
    {
      id: "sec1",
      title: "Accounting Operations",
      competencies: [
        {id:"t1",name:"Accounting Principles",desc:"Understanding of accounting principles and standards"},
        {id:"t2",name:"Accounting Software",desc:"Proficiency in accounting software"},
        {id:"t3",name:"Payment Processing",desc:"Knowledge of payment processing workflows"},
        {id:"t4",name:"Vendor Management",desc:"Ability to manage vendor relationships"},
      ]
    },
    {
      id: "sec2",
      title: "Control & Risk",
      competencies: [
        {id:"t5",name:"Data Analysis",desc:"Ability to analyse financial data"},
        {id:"t6",name:"Compliance & Regulations",desc:"Knowledge of compliance and regulatory requirements"},
        {id:"t7",name:"Time Management",desc:"Effective management of time and priorities"},
        {id:"t8",name:"Risk Management",desc:"Ability to identify and mitigate financial risks"},
      ]
    }
  ]},
  "store-manager": { label:"Store Manager", department:"Supply Chain", sections: [
    {
      id: "sec1",
      title: "Storefront & Assets",
      competencies: [
        {id:"t1",name:"Store Operations",desc:"Knowledge of store operations"},
        {id:"t2",name:"Loss Prevention",desc:"Inventory control, security protocols and theft prevention"},
        {id:"t3",name:"Inventory Management",desc:"Inventory reporting and control"},
        {id:"t4",name:"Customer Service",desc:"Internal and external client management"},
      ]
    },
    {
      id: "sec2",
      title: "Operations & Quality",
      competencies: [
        {id:"t5",name:"Data Analysis",desc:"Ability to analyse operational data"},
        {id:"t6",name:"Time Management",desc:"Effective management of time and priorities"},
        {id:"t7",name:"Material Handling",desc:"Knowledge of paper and material handling"},
        {id:"t8",name:"Quality Control",desc:"Inspection, testing and quality assurance"},
      ]
    }
  ]},
  "client-service": { label:"Client Service", department:"Client Service", sections: [
    {
      id: "sec1",
      title: "Service Delivery",
      competencies: [
        {id:"t1",name:"SLA Management",desc:"Service Level Agreement management"},
        {id:"t2",name:"Client Confidentiality",desc:"Maintaining client confidentiality"},
        {id:"t3",name:"Data Security",desc:"Knowledge of data security practices"},
        {id:"t4",name:"Active Listening",desc:"Ability to listen and understand client needs"},
      ]
    },
    {
      id: "sec2",
      title: "Communication & Analytics",
      competencies: [
        {id:"t5",name:"Data Analysis",desc:"Ability to analyse client data"},
        {id:"t6",name:"Problem Solving",desc:"Identifying and resolving client issues"},
        {id:"t7",name:"Time Management",desc:"Effective management of time and client priorities"},
        {id:"t8",name:"Phone & Email Etiquette",desc:"Professional communication via phone and email"},
      ]
    }
  ]},
  "it-administrator": { label:"IT Administrator", department:"IT", sections: [
    {
      id: "sec1",
      title: "Infrastructure & Security",
      competencies: [
        {id:"t1",name:"Network Admin",desc:"Managing company network and connectivity"},
        {id:"t2",name:"Cybersecurity",desc:"Data protection and threat mitigation"},
        {id:"t3",name:"Cloud Services",desc:"Managing Azure/AWS or local server instances"},
        {id:"t4",name:"Hardware Support",desc:"Maintenence of systems and peripherals"},
      ]
    },
    {
      id: "sec2",
      title: "Dev & Ops",
      competencies: [
        {id:"t5",name:"Scripting",desc:"Bash, Python or PowerShell automation"},
        {id:"t6",name:"Backup & Recovery",desc:"Disaster recovery planning and execution"},
        {id:"t7",name:"Database Management",desc:"SQL/NoSQL database administration"},
        {id:"t8",name:"Doc & Reporting",desc:"Technical writing and inventory tracking"},
      ]
    }
  ]},
};

export const BEHAVIOURAL: BehaviouralCompetency[] = [
  {id:"b1",name:"Work Attitude",def:"Willingness to accept new responsibilities; positive approach to challenges."},
  {id:"b2",name:"Punctuality",def:"Punctual to work station."},
  {id:"b3",name:"Relationship Management",def:"Friendly and welcoming demeanor; polite with zero complaints."},
  {id:"b4",name:"Feedback",def:"Receives feedback objectively with willingness to make improvements."},
  {id:"b5",name:"Achieving Results",def:"Self-driven in planning and execution of each deliverable."},
  {id:"b6",name:"Speed",def:"Displays a sense of urgency and speed in delivering tasks."},
  {id:"b7",name:"Accountability",def:"Takes ownership and responsibility for actions and results."},
  {id:"b8",name:"Integrity",def:"Acts in an ethical, honest, and professional manner."},
  {id:"b9",name:"Leadership (Self)",def:"Self-awareness, problem solving, continuous learning."},
  {id:"b10",name:"Leadership (Others)",def:"Managing and motivating team, decision making, conflict management."},
];

export const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
export const MONTH_KEYS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
export const STAGES = ["Setup", "Self-Appraisal", "Supervisor Review", "HOD Review", "Dispute Window", "Submission"];
export const STAGE_KEYS = ["setup", "self", "supervisor", "hod", "dispute", "submission"];

export const RATING_SCALE: RatingScale[] = [
  {score:5,range:"81+",   label:"Exemplary",                    color:"#00C48C", colorHex:"#00C48C"},
  {score:4,range:"71–80", label:"Exceeds Expectation",          color:"#4EA8DE", colorHex:"#4EA8DE"},
  {score:3,range:"61–70", label:"Meets Expectations",           color:"#F5A623", colorHex:"#F5A623"},
  {score:2,range:"51–60", label:"Averagely Meets Expectations", color:"#FF6B35", colorHex:"#FF6B35"},
  {score:1,range:"≤50",   label:"Below Expectation",            color:"#E74C3C", colorHex:"#E74C3C"},
];

export let DRAFT_QUESTIONNAIRES: any[] = [];

export let INITIAL_APPRAISALS: Record<string, Appraisal> = {};

// Scoring weights store
export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  id: "default",
  keyAccountabilities: DEFAULT_SECTION_WEIGHTS.keyAccountabilities,
  technical: DEFAULT_SECTION_WEIGHTS.technical,
  behavioural: DEFAULT_SECTION_WEIGHTS.behavioural,
  itemWeights: { keyAccountabilities: {}, technical: {}, behavioural: {} },
  version: 1,
  updatedAt: new Date(0).toISOString(),
  updatedBy: "system",
};

export function equalSplitWeights(itemIds: string[]): Record<string, number> {
  if (itemIds.length === 0) return {};
  const each = 100 / itemIds.length;
  return Object.fromEntries(itemIds.map(id => [id, each]));
}

export function rebalanceOnItemCountChange(
  currentWeights: Record<string, number>,
  newItemIds: string[]
): Record<string, number> {
  if (newItemIds.length === 0) return {};

  const oldSum = Object.values(currentWeights).reduce((sum, value) => sum + (Number(value) || 0), 0);
  const addedIds = newItemIds.filter(id => !(id in currentWeights));
  const keptIds = newItemIds.filter(id => id in currentWeights);

  if (addedIds.length > 0) {
    const newItemShare = 100 / newItemIds.length;
    const roomToMake = newItemShare * addedIds.length;
    const scale = oldSum > 0 ? (100 - roomToMake) / oldSum : 0;
    const result: Record<string, number> = {};
    for (const id of keptIds) result[id] = (Number(currentWeights[id]) || 0) * scale;
    for (const id of addedIds) result[id] = newItemShare;
    return result;
  }

  const keptSum = keptIds.reduce((sum, id) => sum + (Number(currentWeights[id]) || 0), 0);
  const scale = keptSum > 0 ? 100 / keptSum : 0;
  return Object.fromEntries(keptIds.map(id => [id, (Number(currentWeights[id]) || 0) * scale]));
}

export let SCORING_WEIGHTS: Record<string, ScoringWeights> = {};

export function updateScoringWeights(roleKey: string, weights: ScoringWeights) {
  SCORING_WEIGHTS = { ...SCORING_WEIGHTS, [roleKey]: weights };
}

export function resolveWeights(jobRoleKey: string | null | undefined): ScoringWeights {
  if (jobRoleKey && SCORING_WEIGHTS[jobRoleKey]) {
    return SCORING_WEIGHTS[jobRoleKey];
  }
  return SCORING_WEIGHTS["default"] || DEFAULT_SCORING_WEIGHTS;
}

// Per-item 1-5 rating labels for competencies
export const ITEM_RATING_LABELS: Record<number, string> = DEFAULT_ITEM_RATING_LABELS;
