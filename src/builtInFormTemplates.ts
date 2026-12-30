import { FormTemplate, FormTemplateItem } from './types';
import { createDefaultTemplate, equalTemplateItemWeights } from './formTemplate';

type ItemDefinition = {
  label: string;
  weight?: number;
  description?: string;
};

type FormDefinition = {
  id: string;
  name: string;
  department: string;
  appliesTo?: string[];
  kra: ItemDefinition[];
  technical: ItemDefinition[];
  behavioural: ItemDefinition[];
};

const commonBehavioural: ItemDefinition[] = [
  {
    label: 'Work Attitude',
    description: 'Willingness to accept new responsibilities with growing work responsibility; shows positive approach when encountered with challenges. Works collaboratively with line head & colleagues to achieve defined objectives',
  },
  { label: 'Punctuality', description: 'Punctual to work station' },
  {
    label: 'Relationship Management',
    description: 'Has a friendly and welcoming demeanor; comports self properly, polite with zero complaints.',
  },
  {
    label: 'Feedback',
    description: 'Receives feedback objectively with a willingness to make improvements where necessary',
  },
  {
    label: 'Achieving Results',
    description: 'Self-driven in planning and execution of each deliverable.',
  },
  { label: 'Speed', description: 'Display a sense of urgency and speed in delivering tasks' },
  {
    label: 'Accountability',
    description: 'Take ownership and responsibility for actions and their results. Also, accept both risks and rewards, trusting that risk out of good-faith will not be punished.',
  },
  { label: 'Integrity', description: 'Act in an ethical, honest, and professional manner' },
  {
    label: 'Leadership - Leading Self',
    description: 'Self-awareness, problem solving, continuous learning, etc.',
  },
  {
    label: 'Leadership - Leading Others',
    description: 'Managing and motivating team, decision making, influencing and conflict management, collaboration, teamwork and managing complexity etc.',
  },
];

const practicalBehavioural: ItemDefinition[] = [
  commonBehavioural[0],
  commonBehavioural[1],
  {
    label: 'Respectful interaction',
    description: 'Has a friendly and welcoming demeanor; comports self properly, polite with zero complaints.',
  },
  commonBehavioural[3],
  commonBehavioural[4],
  commonBehavioural[5],
  { label: 'Accountability', description: 'Take ownership of mistakes and learn from them' },
  commonBehavioural[7],
  { label: 'Reliability', description: 'Dependable and responsible in completing tasks' },
  { label: 'Self-improvement', description: 'Strive for continuous learning and self-improvement' },
];

const definitions: FormDefinition[] = [
  {
    id: 'pre-press-manager',
    name: 'Pre Press Manager',
    department: 'Production',
    kra: [
      { label: 'Planning & Efficiency', weight: 50 },
      { label: 'Imposition', weight: 20 },
      { label: 'Plating stage & Lithography', weight: 15 },
      { label: 'Learning & Development', weight: 10 },
      { label: 'Reporting', weight: 5 },
    ],
    technical: [
      { label: 'Work Flow Management', description: 'Oversees the prepress workflow from file submission to output, ensuring efficiency and accuracy.' },
      { label: 'Color Management', description: 'Manages color consistency across all devices and proofs, ensuring accuracy and adherence to standards' },
      { label: 'Quality control', description: 'Ensures all materials meet quality standards before going to press.' },
      { label: 'Problem-Solving', description: 'Troubleshoots technical issues with digital files, software, and equipment.' },
      { label: 'Technical Proficiency', description: 'Demonstrates expertise in relevant software (e.g., Adobe Creative Suite, workflow software).' },
      { label: 'Innovation', description: 'Recommends and implements new methods or technologies.' },
      { label: 'Plate-Making', description: 'Oversees the production of high-quality printing plates' },
      { label: 'Time Management' },
    ],
    behavioural: commonBehavioural,
  },
  {
    id: 'store-executive',
    name: 'Store Executive',
    department: 'Supply Chain',
    appliesTo: ['store-manager'],
    kra: [
      { label: 'Supply Management', weight: 40 },
      { label: 'Dispatch Management & optimization Management', weight: 30 },
      { label: 'Stocktaking Management', weight: 20 },
      { label: 'Reporting & Personal Development', weight: 10 },
    ],
    technical: [
      { label: 'Stock counting & reconciliation' },
      { label: 'Inventory control & reporting' },
      { label: 'Store maintenance & housekeeping' },
      { label: 'Computer skills' },
      { label: 'Product categorization & classification' },
    ],
    behavioural: [
      ...commonBehavioural.slice(0, 9),
      { label: 'Time Management and organization', description: 'Prioritize tasks, manage time efficiently, and maintain an organized environment' },
    ],
  },
  {
    id: 'prepress-junior',
    name: 'Prepress Junior',
    department: 'Production',
    kra: [
      { label: 'Planning Efficiency', weight: 40 },
      { label: 'Imposition', weight: 30 },
      { label: 'Plating Stage Lithography', weight: 25 },
      { label: 'Personal Development', weight: 5 },
    ],
    technical: [
      { label: 'Familiarity with various file formats including PDF, EPS, JPEG, and TIFF' },
      { label: 'Image editing', description: 'Proficiency in image editing software, Adobe and Photoshop' },
      { label: 'Page layout', description: 'Knowledge of page layout software like Adobe, InDesign' },
      { label: 'Preflight checking', description: 'Ability to perform preflight checks on files, color mode and font embedding' },
      { label: 'Quality control', description: 'Knowledge of quality control procedures, including checking for image quality, color accuracy and layout' },
      { label: 'Computer to plate (CTP) Systems', description: 'Understanding of CTP systems including plate setters and plate processors' },
      { label: 'Trouble shooting', description: 'File errors and printing problems' },
      { label: 'Problem solving' },
    ],
    behavioural: commonBehavioural,
  },
  {
    id: 'supervisors-above-press',
    name: 'Supervisors and Above (Press)',
    department: 'Production',
    kra: [
      { label: 'Production Efficiency', weight: 40 },
      { label: 'Quality/ S.O.P', weight: 40 },
      { label: 'Maintenance', weight: 10 },
      { label: 'Reporting', weight: 5 },
      { label: 'Personal development', weight: 5 },
    ],
    technical: [
      { label: 'Technical knowledge displayed on the job/ trouble shooting' },
      { label: 'Error rate' },
      { label: 'Attention to hourly quality checks' },
      { label: 'Preventive maintenance culture' },
      { label: 'Knowledge of impression, registration and color adjustment' },
      { label: 'Understanding of print quality standards - density, register, color' },
      { label: 'Knowledge of corrective actions for print/ post press quality issues' },
      { label: 'Reporting' },
    ],
    behavioural: commonBehavioural,
  },
  {
    id: 'default',
    name: 'Data Entry - Finance',
    department: 'Finance',
    appliesTo: ['finance-data-entry', 'accounts-payable', 'treasury-manager'],
    kra: [
      { label: 'Petty cash Account payment & Reconciliation', weight: 35 },
      { label: 'Software optimization', weight: 30 },
      { label: 'Obligation and Monitoring', weight: 15 },
      { label: 'Sale of waste', weight: 20 },
      { label: 'Reporting & personal Development', weight: 0 },
    ],
    technical: [
      { label: 'Understanding of accounting principles and standard' },
      { label: 'Accounting software' },
      { label: 'Database management' },
      { label: 'Data Analysis' },
      { label: 'Data Management' },
      { label: 'Compliance Regulations' },
      { label: 'Time management' },
      { label: 'Attention to detail' },
    ],
    behavioural: commonBehavioural,
  },
  {
    id: 'graphic',
    name: 'Graphic',
    department: 'Production',
    kra: [
      { label: 'Preflighting', weight: 50 },
      { label: 'Design Origination', weight: 25 },
      { label: 'S.O. P', weight: 10 },
      { label: 'Branding', weight: 10 },
      { label: 'Personal Development', weight: 5 },
    ],
    technical: [
      { label: 'Graphic design and software proficiency', description: 'Adobe Photoshop, Adobe Illustrator, Adobe InDesign and CorelDRAW' },
      { label: 'Knowledge of Printing Processes' },
      { label: 'Prepress and production skills' },
      { label: 'Color Management', description: 'Understanding color system and consistency' },
      { label: 'Typographical Skills' },
      { label: 'Layout and composition' },
      { label: 'Image Editing and retouching' },
      { label: 'Attention to detail and quality' },
    ],
    behavioural: commonBehavioural,
  },
  {
    id: 'hr-office-assistant',
    name: 'HR Office Assistant',
    department: 'Human Resources',
    kra: [
      { label: 'Recruitment, selection, placement & induction of temporary staff - causal', weight: 20 },
      { label: 'Temporary Staff payroll Management', weight: 20 },
      { label: 'HR Administration & Strategic Support', weight: 20 },
      { label: 'Staff Learning & Development (Support)', weight: 10 },
      { label: 'Staff administration', weight: 20 },
      { label: 'Report & personal Development', weight: 10 },
    ],
    technical: [
      { label: 'Data Entry and Management' },
      { label: 'Payroll processing', description: 'Basic Knowledge of payroll processing principles' },
      { label: 'Benefit administration' },
      { label: 'Communication and collaboration' },
      { label: 'Customer service' },
      { label: 'Confidentiality and discretion' },
      { label: 'Teamwork' },
      { label: 'Time Management' },
    ],
    behavioural: commonBehavioural,
  },
  {
    id: 'polar',
    name: 'Polar',
    department: 'Production',
    kra: [
      { label: 'Job Planning', weight: 10 },
      { label: 'Production/ Workforce Planning & Monitoring', weight: 30 },
      { label: 'S.O.P/ Quality', weight: 30 },
      { label: 'PMC', weight: 10 },
      { label: 'Outsourcing', weight: 5 },
      { label: 'Documentation & Reporting', weight: 10 },
      { label: 'Continuous Leaning & development', weight: 5 },
    ],
    technical: [
      { label: 'Cutting Accuracy' },
      { label: 'Ability to program the machine to perform various tasks' },
      { label: 'Speed and productivity' },
      { label: 'Maintenance and trouble shooting' },
      { label: 'Ability to set up and operate the polar machine safely and efficiently' },
      { label: 'Ability to replace cutting tools; knives and blades' },
      { label: 'Routine maintenance' },
      { label: 'Ability to set cutting parameters; cutting speed, pressure, angle etc' },
    ],
    behavioural: practicalBehavioural,
  },
  {
    id: 'drivers',
    name: 'Drivers',
    department: 'Administration',
    kra: [
      { label: 'MAINTENANCE', weight: 55, description: 'Maintenance of assigned car; monitor validity of car papers; wash exterior and interior of car; ensure zero accident' },
      { label: 'DRIVING MANAGEMENT', weight: 45, description: 'Properly dressed at all times in approved uniform; maintain log book of movement and fuelling records; ensure safe parking of the vehicle when on duty and outside the premises' },
    ],
    technical: [
      { label: 'Trouble shooting', description: 'Identify and report vehicle issues' },
      { label: 'Regulatory Compliance' },
      { label: 'Time Management' },
      { label: 'Basic maintenance', description: 'Routine maintenance tasks' },
      { label: 'Map reading', description: 'Read and interpret maps' },
      { label: 'Vehicle inspection' },
      { label: 'Safety checks', description: 'Tires, brakes, lights etc' },
      { label: 'Reporting' },
    ],
    behavioural: practicalBehavioural,
  },
  {
    id: 'junior-production-stitchmaster',
    name: 'Junior Production Staff (Stitchmaster)',
    department: 'Production',
    kra: [
      { label: 'OUTPUT', weight: 40 },
      { label: 'QUALITY', weight: 40 },
      { label: 'MAINTENANCE', weight: 10 },
      { label: 'PERSONAL DEVELOPMENT', weight: 10 },
    ],
    technical: [
      { label: 'Basic understanding of post press operations - stitchmaster' },
      { label: 'Familiarity with press safety procedures' },
      { label: 'Ability to assist in machine maintenance' },
      { label: 'Basic knowledge of ink management and color control' },
      { label: 'Basic understanding of print quality standards - density, registration and color' },
      { label: 'Ability to inspect and identify basic print defects' },
      { label: 'Attention to detail' },
      { label: 'Time management and productivity' },
    ],
    behavioural: practicalBehavioural,
  },
  {
    id: 'utility-officers',
    name: 'Utility Officers',
    department: 'Operations',
    kra: [
      { label: 'Power Management', weight: 30 },
      { label: 'Machine breakdown/ Repairs', weight: 10 },
      { label: 'PMC', weight: 20 },
      { label: 'Facility/ Utility', weight: 30 },
      { label: 'Personal Development', weight: 10 },
    ],
    technical: [
      { label: 'Maintenance and Repairs', description: 'Complete 100% routine maintenance tasks on schedule' },
      { label: 'Inventory management', description: 'Monitors and reports on utility stocks and materials, and requests supplies as needed to prevent shortages.' },
      { label: 'Equipment Operations', description: 'Safely and proficiently operates all relevant tools, vehicles, and equipment necessary for the job.' },
      { label: 'Response to requests', description: 'Handles requests from other staff or clients in a timely and professional manner. Responds promptly to emergencies or service calls.' },
      { label: 'Quality of work', description: 'Completes all tasks accurately, thoroughly, and professionally. Work contains a high degree of accuracy and precision.' },
      { label: 'Quantity of work', description: 'Maintains a productive output and completes the required volume of work in a timely and efficient manner.' },
      { label: 'Safety and compliance', description: 'Consistently follow all safety protocols, regulations, and standard operating procedures to maintain a safe work environment.' },
      { label: 'Time management' },
    ],
    behavioural: commonBehavioural,
  },
];

function itemId(prefix: string, label: string): string {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${prefix}-${slug}`;
}

function buildItems(definitions: ItemDefinition[], prefix: string, input: FormTemplateItem['selfInput'], required = true): FormTemplateItem[] {
  const weighted = equalTemplateItemWeights(definitions.map((definition, index) => ({
    id: itemId(prefix, `${index + 1}-${definition.label}`),
    label: definition.label,
    description: definition.description,
  })));
  return weighted.map((item, index): FormTemplateItem => ({
    ...item,
    ...(definitions[index].weight !== undefined ? { weight: definitions[index].weight! } : {}),
    required,
    selfInput: input,
    reviewerInput: input === 'text' ? 'text' : input === 'none' ? 'none' : 'rating',
  }));
}

export function createUploadedFormTemplates(actor = 'system', now = new Date().toISOString()): FormTemplate[] {
  return definitions.map(definition => {
    const template = createDefaultTemplate(
      definition.id,
      definition.name,
      definition.department,
      definition.technical.map((item, index) => ({
        id: itemId('technical', `${index + 1}-${item.label}`),
        label: item.label,
        description: item.description,
      })),
      definition.behavioural.map((item, index) => ({
        id: itemId('behavioural', `${index + 1}-${item.label}`),
        name: item.label,
        def: item.description,
      })),
      actor,
      now,
    );
    template.appliesTo = [definition.id, ...(definition.appliesTo || [])];

    const kra = template.sections.find(section => section.type === 'kra')!;
    kra.title = 'Key Result Areas (KRA)';
    kra.items = buildItems(definition.kra, 'kra', 'percentage');

    const technical = template.sections.find(section => section.type === 'technical')!;
    technical.title = 'Technical Competencies';
    technical.items = buildItems(definition.technical, 'technical', 'rating');

    const behavioural = template.sections.find(section => section.type === 'behavioural')!;
    behavioural.title = 'Behavioural Competencies';
    behavioural.items = buildItems(definition.behavioural, 'behavioural', 'rating');

    return template;
  });
}
