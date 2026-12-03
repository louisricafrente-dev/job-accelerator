// --------------------------------------------------------------------------
// JOB APPLICATION ACCELERATOR - CLIENT WORKSTATION
// State Management, Live Filter Engine, Keyboard Controls, Pitch Generator
// --------------------------------------------------------------------------

// State management
let currentViewMode = 'tech'; // 'tech' or 'va'
let currentStatus = 'new';
let viewFilters = {};
let currentPipelineStage = 'All';
let gmailMessages = [];
let activeGmailCategory = 'ALL';
let gmailSearchQuery = '';
let latestByStage = {};
let currentViewerMessageId = null;
let selectedLevels = new Set(['All']);
let currentLevel = 'All';
let currentRole = 'All';
const ROLE_OPTIONS = {
  'Web/Software Dev': [
    ['Software Engineer / Developer', 'Software engineer & general developer'],
    ['Application / Systems Dev', 'Application & systems developer'],
    ['Mobile', 'Mobile development (Android / Kotlin / iOS / CMP)'],
    ['Frontend', 'Frontend development (React / Next.js / Web)'],
    ['Backend', 'Backend development (Node / PHP / Java / .NET)'],
    ['Full Stack', 'Full-stack development (MERN / Web)'],
    ['AI Development', 'AI development (Agents / RAG / LLM / Automation)'],
    ['API & Database Dev', 'API, SQL, database & integration developer'],
    ['CMS / ERP / Low-Code Dev', 'CMS, ERP & low-code (WordPress / Shopify / SAP / Salesforce)'],
  ],
  'QA / Testing': [
    ['QA Engineer / Tester', 'QA engineer, software tester & test analyst'],
    ['Manual QA', 'Manual QA & functional testing'],
    ['QA Automation / SDET', 'QA automation, SDET & Playwright / Cypress'],
    ['Mobile & API QA', 'Mobile, Android, API & performance QA'],
  ],
  'IT / Cloud / Infrastructure': [
    ['IT Support', 'IT support & infrastructure (Helpdesk / Service Desk)'],
    ['Application & Product Support', 'Application, software & product support engineer'],
    ['Network & NOC', 'Network engineer, NOC & network administrator'],
    ['Systems & DB Admin', 'Systems, server & database administrator (SysAdmin / DBA)'],
    ['DevOps / Cloud', 'DevOps & cloud (AWS / Azure / GCP / SRE / Release)'],
    ['CRM & Platform Admin', 'CRM, Salesforce & ServiceNow administrator'],
  ],
  'Cybersecurity': [
    ['Cybersecurity / SOC Analyst', 'Cybersecurity, InfoSec & SOC analyst'],
    ['Security & DevSecOps Engineer', 'Security, AppSec & DevSecOps engineer'],
    ['IAM & IT Audit', 'IAM engineer, GRC & IT auditor'],
  ],
  'Data/AI/ML': [
    ['Data Analyst', 'Data analyst & business intelligence (BI / Power BI)'],
    ['Data Engineering', 'Data engineering, ETL & analytics engineer'],
    ['Data Science', 'Data science & statistical modeling'],
    ['AI / ML', 'Machine learning & research (ML / MLOps / NLP)'],
    ['Business / Systems Analyst', 'Business & systems analyst (Technical BA)'],
    ['Analyst', 'Other analyst roles (GIS / Operations / Reporting)'],
  ],
  'Virtual Assistant': [
    ['General VA & Trainee', 'General VA & entry-level trainee (Cyberbacker / Athena)'],
    ['Administrative Support', 'Administrative support, email & calendar'],
    ['Executive Assistance', 'Executive assistance & EA'],
    ['Customer Support', 'Customer support & chat / email service'],
    ['Technical Support', 'Technical support & tech documentation'],
    ['Data Entry', 'Data entry, encoding & research'],
  ],
  'Video Editor': [
    ['Short-Form / CapCut Editor', 'Short-form, CapCut, Reels & TikTok editor'],
    ['Long-Form / YouTube Editor', 'YouTube, vlog & long-form video editor'],
  ],
};
const ROLE_LABELS = {All: 'All jobs', 'Web/Software Dev': 'Software Development', 'Data/AI/ML': 'Data & Analytics',
  'QA / Testing': 'QA & Testing', 'IT / Cloud / Infrastructure': 'IT, Cloud & Infrastructure',
  'Cybersecurity': 'Cybersecurity', 'Virtual Assistant': 'VA & Admin', 'Video Editor': 'Video Editor'};

function roleFamily(role) {
  if (role === 'Software Development') return 'Web/Software Dev';
  return Object.keys(ROLE_OPTIONS).find(family => family === role || ROLE_OPTIONS[family].some(([value]) => value === role)) || 'All';
}

function roleLabel(role) {
  return ROLE_LABELS[role] || Object.values(ROLE_OPTIONS).flat().find(([value]) => value === role)?.[1] || role;
}

function syncRoleControls() {
  const activeRole = currentViewMode === 'va' ? 'Virtual Assistant' : currentRole;
  const normalizedRole = activeRole === 'Software Development' ? 'Web/Software Dev' : activeRole;
  const family = roleFamily(normalizedRole);
  const help = document.getElementById('role-filter-help');
  if (help) help.textContent = family === 'Video Editor'
    ? 'Basic CapCut edits from OLJ, Freelancer, Indeed and JobStreet. Collected over the latest 7 days; review workload and samples.'
    : 'Optional. Narrow the category to a specific role.';
  document.querySelectorAll('#role-group .filter-chip').forEach(chip => {
    const active = chip.dataset.val === family;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
  const select = document.getElementById('role-specialty-select');
  if (!select) return;
  const families = family === 'All' ? Object.keys(ROLE_OPTIONS) : [family];
  select.innerHTML = `<option value="${escapeHtml(family)}">All roles${family === 'All' ? '' : ' in ' + escapeHtml(roleLabel(family))}</option>` +
    families.map(group => `<optgroup label="${escapeHtml(roleLabel(group))}">${ROLE_OPTIONS[group].map(([value, label]) =>
      `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join('')}</optgroup>`).join('');
  select.value = normalizedRole;
  select.classList?.toggle?.('is-filtered', normalizedRole !== family && normalizedRole !== 'All');
}
let currentPlatform = 'All';
let currentDateFilter = '7days';
let hasSalaryOnly = false;
let remoteOnly = false;
let bulacanMode = false;
let bulacanIncludeQC = false;
let bulacanSubView = 'jobs';
window.bulacanIncludeQC = false;
let hideSenior = false;
let filterBySkillsOnly = false;
let vaTrainingEnabled = localStorage.getItem('job_accel_va_training_enabled') === 'true';
let autoSyncEnabled = localStorage.getItem('job_accel_auto_sync_enabled') !== 'false';
let searchQuery = '';
let jobsList = [];
let selectedIndex = 0;
let searchDebounceTimer = null;
let currentStats = {};
let bulkSelectMode = false;
let selectedJobIds = new Set();
let splitViewMode = localStorage.getItem('job_accel_split_view') === '1';
let isFilterDeckCollapsed = localStorage.getItem('job_accel_filter_deck_collapsed') === '1';
const CANDIDATE_DEFAULT_STACK = 'Kotlin, Jetpack Compose, React, Next.js, TypeScript, Node.js, Express, MySQL, Tailwind CSS, Junior / Entry';
let userStack = localStorage.getItem('job_accel_user_stack') || CANDIDATE_DEFAULT_STACK;

// Categorized preset skills for developer clarity & fast discovery (Comprehensive Taxonomy A-M)
const PRESET_CATEGORIES = [
  {
    category: "Virtual Assistant (Entry/Trainee Matrix)",
    skills: [
      "Virtual Assistant", "VA", "Executive Assistant", "Administrative Assistant",
      "Remote Assistant", "Training Provided", "Paid Training", "Will Train",
      "No Experience", "Entry Level", "Trainee", "Cyberbacker", "Athena",
      "Virtudesk", "Pineapple Staffing", "Data Entry", "Email Management",
      "Calendar Management", "Customer Support", "Research Assistant"
    ]
  },
  {
    category: "Job Titles & Seniority (Priority 1)",
    skills: [
      "Junior / Entry", "Software Engineer", "Software Developer", "Application Developer",
      "Associate Software Engineer", "Junior Software Engineer", "Graduate Software Engineer",
      "Entry Level Software Engineer", "Software Engineer I", "Software Development Engineer",
      "SDE I", "Programmer", "Computer Programmer", "Application Engineer", "Product Engineer",
      "Platform Engineer", "Systems Developer", "Systems Engineer", "Web Developer",
      "Mobile Developer", "Android Developer", "iOS Developer", "Frontend Developer",
      "Backend Developer", "Full Stack Developer", "API Developer", "Integration Developer",
      "DevOps Engineer", "QA Automation Engineer", "Software Development Intern",
      "Android Developer Intern", "Web Developer Intern", "Mobile Developer Intern",
      "Trainee Software Developer", "Graduate Developer", "Remote Software Developer"
    ]
  },
  {
    category: "Android & Mobile Engineering (Priority 2)",
    skills: [
      "Android / Kotlin", "Kotlin Coroutines", "Kotlin Flow", "StateFlow", "SharedFlow",
      "Jetpack Compose", "Android Media3", "ExoPlayer", "Jetpack Navigation", "Android SDK",
      "Android Studio", "MVVM", "MVI", "Clean Architecture", "Hilt", "Dagger", "Koin",
      "Dependency Injection", "Retrofit", "OkHttp", "REST API Integration", "Room DB",
      "Room Persistence Library", "DataStore", "WorkManager", "Paging 3", "Jetpack Lifecycle",
      "ViewModel", "LiveData", "Material Design 3", "Android UI Testing", "Espresso",
      "Compose UI Testing", "JUnit", "MockK", "Gradle", "Kotlin DSL", "Compose Multiplatform",
      "Kotlin Multiplatform", "KMP", "KMM", "Kotlin Native", "Flutter", "Dart",
      "React Native", "Expo", "iOS / Swift", "SwiftUI", "iOS SDK", "Objective-C",
      "Xamarin", ".NET MAUI", "Ionic", "Capacitor", "NativeScript", "Appium",
      "Firebase Cloud Messaging", "Push Notifications", "Deep Linking", "Offline-First Architecture"
    ]
  },
  {
    category: "Frontend & Web Development (Priority 3)",
    skills: [
      "React", "Next.js", "TypeScript", "JavaScript", "HTML / CSS", "Tailwind CSS",
      "Angular", "Vue.js", "Nuxt.js", "Svelte", "SvelteKit", "Astro", "Remix", "Gatsby",
      "Vite", "Webpack", "Babel", "Redux", "Redux Toolkit", "Zustand", "TanStack Query",
      "React Query", "Jotai", "Recoil", "Pinia", "Vuex", "RxJS", "jQuery", "Bootstrap",
      "Sass", "SCSS", "Less", "CSS Modules", "Styled Components", "Emotion", "Shadcn UI",
      "Radix UI", "Material UI", "MUI", "Chakra UI", "Ant Design", "Storybook",
      "Responsive Web Design", "Web Accessibility", "WCAG", "Progressive Web Apps", "PWA",
      "Server-Side Rendering", "SSR", "Static Site Generation", "SSG",
      "Web Performance Optimization", "WebSockets", "Web Components", "Figma to React"
    ]
  },
  {
    category: "Backend, API & Server-Side (Priority 3 & 4)",
    skills: [
      "Node.js", "Express", "Python", "Django", "Django REST Framework", "Flask",
      "FastAPI", "Spring Boot", "Spring Framework", "Spring MVC", "Hibernate", "JPA",
      "ASP.NET Core", "ASP.NET MVC", "Entity Framework Core", "Blazor", "PHP / Laravel",
      "Laravel", "Symfony", "CodeIgniter", "Ruby on Rails", "Ruby", "Go / Golang",
      "Rust", "Actix Web", "Axum", "C++", "C", "NestJS", "Hono", "AdonisJS", "Bun",
      "Deno", "Fastify", "Koa.js", "Ktor", "Prisma ORM", "Drizzle ORM", "Sequelize",
      "TypeORM", "SQLAlchemy", "Pydantic", "REST API", "RESTful API", "GraphQL API",
      "gRPC", "Webhooks", "Microservices", "Monolithic Architecture", "Event-Driven Architecture",
      "Message Queues", "RabbitMQ", "Apache Kafka", "Celery", "BullMQ", "OAuth 2.0",
      "OpenID Connect", "JWT Authentication", "API Authentication", "API Integration",
      "API Design", "API Documentation", "Swagger", "OpenAPI Specification", "Postman", "Insomnia"
    ]
  },
  {
    category: "Databases, Caching & Search (Section E)",
    skills: [
      "MySQL", "PostgreSQL", "SQLite", "MongoDB", "SQL", "MariaDB", "Microsoft SQL Server",
      "SQL Server", "Oracle Database", "Oracle SQL", "PL/SQL", "CockroachDB", "Supabase",
      "PlanetScale", "Neon", "DynamoDB", "Amazon RDS", "Amazon Aurora", "Firestore",
      "Cloud Firestore", "Cassandra", "Apache Cassandra", "CouchDB", "Elasticsearch",
      "OpenSearch", "Meilisearch", "Neo4j", "InfluxDB", "TimescaleDB", "ClickHouse",
      "Redis", "Memcached", "Valkey", "Database Design", "Database Administration",
      "Database Optimization", "Query Optimization", "Database Migration", "ORM",
      "NoSQL", "Relational Database", "Data Modeling"
    ]
  },
  {
    category: "Cloud, DevOps & Infrastructure (Priority 5)",
    skills: [
      "Google Cloud Platform", "GCP", "Microsoft Azure", "AWS", "AWS Lambda", "Amazon ECS",
      "Amazon EKS", "Amazon S3", "CloudFront", "API Gateway", "Firebase Hosting",
      "Firebase", "Vercel", "Netlify", "Render", "Railway", "Fly.io", "Cloudflare",
      "Cloudflare Workers", "Kubernetes", "Helm", "Terraform", "Pulumi", "Ansible",
      "Jenkins", "GitHub Actions", "GitLab CI/CD", "Bitbucket Pipelines", "CircleCI",
      "Argo CD", "Continuous Integration", "Continuous Deployment", "CI/CD",
      "Infrastructure as Code", "Linux", "Ubuntu", "Bash", "Shell Scripting",
      "Nginx", "Apache HTTP Server", "Docker", "Docker Compose", "Containerization",
      "Serverless Architecture", "Monitoring", "Prometheus", "Grafana", "Datadog",
      "Sentry", "OpenTelemetry", "ELK Stack", "Log Management", "Production Deployment",
      "Release Engineering", "Site Reliability Engineering", "SRE"
    ]
  },
  {
    category: "Software Testing, QA & Automation (Priority 5)",
    skills: [
      "Software QA Engineer", "Software Test Engineer", "QA Automation Engineer",
      "Test Automation Engineer", "SDET", "Software Development Engineer in Test",
      "Quality Engineer", "Automation Tester", "Manual Tester", "API Tester",
      "Performance Tester", "Security Tester", "JUnit", "TestNG", "Mockito", "Jest",
      "Vitest", "Mocha", "Chai", "Playwright", "Cypress", "Selenium", "WebdriverIO",
      "Puppeteer", "Robot Framework", "Pytest", "unittest", "JMeter", "k6", "Gatling",
      "REST Assured", "Detox", "Maestro", "XCTest", "Unit Testing", "Integration Testing",
      "End-to-End Testing", "E2E Testing", "Regression Testing", "Smoke Testing",
      "Performance Testing", "Load Testing", "Accessibility Testing", "CI Test Automation",
      "Test-Driven Development", "TDD", "Behavior-Driven Development", "BDD",
      "Code Coverage", "Bug Tracking", "Jira", "Exploratory Testing"
    ]
  },
  {
    category: "Languages & Computer Science Fundamentals (Section H)",
    skills: [
      "C", "C++", "Python", "Ruby", "Rust", "Dart", "Swift", "Objective-C", "Java",
      "Kotlin", "JavaScript", "TypeScript", "PHP", "Go / Golang", "C#", ".NET",
      "Scala", "Clojure", "Elixir", "Erlang", "Haskell", "Perl", "R", "MATLAB",
      "Assembly Language", "PowerShell", "Object-Oriented Programming", "OOP",
      "Functional Programming", "Data Structures", "Algorithms", "Design Patterns",
      "System Design", "Distributed Systems", "Concurrency", "Multithreading",
      "Memory Management", "Compiler Design", "Code Review", "Refactoring", "Debugging",
      "Git", "GitHub", "GitLab", "Bitbucket", "Version Control", "Agile Development",
      "Scrum", "Kanban", "SDLC", "Software Development Life Cycle"
    ]
  },
  {
    category: "AI, Machine Learning & LLMs (Priority 6)",
    skills: [
      "AI Engineer", "Machine Learning Engineer", "Applied AI Engineer",
      "AI Application Developer", "Generative AI Engineer", "LLM Engineer", "MLOps Engineer",
      "Artificial Intelligence", "Machine Learning", "Deep Learning",
      "Natural Language Processing", "NLP", "Computer Vision", "PyTorch", "TensorFlow",
      "scikit-learn", "Hugging Face", "LangChain", "LangGraph", "LlamaIndex", "RAG",
      "Retrieval-Augmented Generation", "Vector Database", "Pinecone", "Weaviate",
      "ChromaDB", "FAISS", "Embeddings", "LLM API Integration", "OpenAI API",
      "Prompt Engineering", "AI Agents", "Model Deployment", "MLflow", "Jupyter Notebook"
    ]
  },
  {
    category: "Game Development (Priority 6)",
    skills: [
      "Game Developer", "Gameplay Programmer", "Game Programmer", "Unity Developer",
      "Unreal Engine Developer", "Game Software Engineer", "Unity", "Unreal Engine",
      "Godot", "C# Game Development", "C++ Game Development", "GDScript", "Game Physics",
      "Game AI", "Multiplayer Game Development", "Game Backend Developer",
      "Game Tools Programmer", "Game UI Programmer", "Game Testing", "PlayFab",
      "Photon Engine", "Mirror Networking", "Game Server Development"
    ]
  },
  {
    category: "Data Engineering & Platforms (Priority 6)",
    skills: [
      "Data Engineer", "Analytics Engineer", "Data Platform Engineer", "ETL Developer",
      "Database Developer", "Big Data Engineer", "Data Infrastructure Engineer",
      "Apache Spark", "PySpark", "Apache Airflow", "dbt", "Apache Flink", "Apache Beam",
      "Databricks", "Snowflake", "BigQuery", "Amazon Redshift", "Azure Data Factory",
      "Google Dataflow", "Data Pipelines", "ETL", "ELT", "Data Warehousing", "Data Lake",
      "Data Lakehouse", "Data Orchestration", "Stream Processing", "Data Quality",
      "Python Data Engineering", "SQL Developer"
    ]
  },
  {
    category: "Security, Systems & Architecture (Section L)",
    skills: [
      "Application Security Engineer", "Product Security Engineer", "Security Software Engineer",
      "DevSecOps Engineer", "Embedded Software Engineer", "Firmware Engineer", "IoT Developer",
      "IoT Engineer", "Robotics Software Engineer", "Systems Programmer",
      "Systems Software Engineer", "Infrastructure Engineer", "Solutions Engineer",
      "Solutions Architect", "Software Architect", "Technical Lead", "Integration Engineer",
      "Middleware Developer", "ERP Developer", "Salesforce Developer", "ServiceNow Developer",
      "SAP Developer", "WordPress Developer", "Shopify Developer", "Low-Code Developer",
      "OutSystems Developer", "Mendix Developer", "Blockchain Developer",
      "Smart Contract Developer", "Web3 Developer", "Solidity Developer"
    ]
  }
];

const PRESET_SKILLS = PRESET_CATEGORIES.flatMap(c => c.skills);

const PIPELINE_STAGES = [
  { key: 'applied', label: 'Applied', short: 'Applied' },
  { key: 'hr_screening', label: 'HR Screening', short: 'Screening' },
  { key: 'tech_exam', label: 'Tech Assessment', short: 'Tech Exam' },
  { key: 'final_interview', label: 'Final Interview', short: 'Final' },
  { key: 'offer', label: 'Job Offer', short: 'Offer' },
  { key: 'rejected', label: 'Archived / Rejected', short: 'Rejected' }
];

// SVG Icon Helpers
const ICONS = {
  check: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  star: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  dismiss: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  pitch: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  external: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
  saveDisk: `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`
};

// --------------------------------------------------------------------------
// SECURITY GATEWAY & MULTI-TENANT ACCESS CONTROL (ADMIN / GUEST SANDBOX)
// --------------------------------------------------------------------------
let currentUserRole = null; // 'admin' | 'guest'
let currentSessionToken = '';
let isDashboardBootstrapped = false;
localStorage.removeItem('job_accel_session_token');

function clientSessionKey(role, id) {
  return btoa(JSON.stringify({ role, id })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '.client';
}

// Retire proxy credentials left by earlier builds in browser storage.
localStorage.removeItem('job_accel_proxy_list');
for (const key of Object.keys(localStorage)) {
  if (!key.endsWith(':settings')) continue;
  try {
    const pending = JSON.parse(localStorage.getItem(key) || '{}');
    if (pending.proxy_list) {
      delete pending.proxy_list;
      localStorage.setItem(key, JSON.stringify(pending));
    }
  } catch (_) {}
}

// Browser authentication uses the HttpOnly session cookie.
const originalFetch = window.fetch;
window.fetch = function(url, options = {}) {
  return originalFetch(url, options).then(response => {
    const urlStr = typeof url === 'string' ? url : (url.url || '');
    if (response.status === 401 && !urlStr.includes('/api/auth/')) {
      currentUserRole = null;
      updateAuthUI();
      showAuthGate();
    }
    return response;
  });
};

// Resilient fetch with exponential backoff and timeout guard for serverless cold starts & wake-from-sleep
async function resilientFetchWithRetry(url, options = {}, retries = 3, backoff = 500) {
  const maxAttempts = Math.max(1, retries);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (options.signal?.aborted) {
      throw Object.assign(new Error('Request cancelled'), { name: 'AbortError' });
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(new Error('Server request timed out')), 20000); // 20s timeout
    const cancel = () => controller.abort(options.signal?.reason || new Error('Request cancelled'));
    options.signal?.addEventListener?.('abort', cancel, { once: true });
    let res;
    try {
      const fetchOpts = { ...options, signal: controller.signal };
      res = await window.fetch(url, fetchOpts);
    } catch (err) {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener?.('abort', cancel);
      if (options.signal?.aborted) throw err;
      const normalizedErr = (controller.signal.aborted && err?.name === 'AbortError')
        ? new Error('Request timed out while loading opportunities. Please try again.')
        : err;
      if (attempt + 1 >= maxAttempts) {
        console.warn(`Resilient fetch warning for ${url}:`, normalizedErr);
        throw normalizedErr;
      }
      await new Promise(r => setTimeout(r, backoff * Math.pow(2, attempt)));
      continue;
    }

    clearTimeout(timeoutId);
    options.signal?.removeEventListener?.('abort', cancel);
    if (res.ok || res.status === 401 || res.status === 404) return res;
    if (attempt + 1 >= maxAttempts) return res;
    await new Promise(r => setTimeout(r, backoff * Math.pow(2, attempt)));
  }
  throw new Error('Fetch retry count must be positive');
}

// --------------------------------------------------------------------------
// LOCAL-FIRST PERSISTENCE ENGINE (OFFLINE & IDLE-PROOF CLIENT ARCHITECTURE)
// --------------------------------------------------------------------------
const LOCAL_STATUS_KEY = 'job_accel_status_overrides';

function overrideStorageKey(token = currentSessionToken) {
  try {
    const raw = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
    const session = JSON.parse(atob(raw.padEnd(Math.ceil(raw.length / 4) * 4, '=')));
    return `${LOCAL_STATUS_KEY}:${session.role}:${session.id}`;
  } catch (_) {
    return `${LOCAL_STATUS_KEY}:locked`;
  }
}

function getLocalStatusOverrides() {
  try {
    const raw = localStorage.getItem(overrideStorageKey());
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function saveLocalStatusOverride(jobId, updates) {
  try {
    const overrides = getLocalStatusOverrides();
    const idKey = String(jobId);
    overrides[idKey] = {
      ...(overrides[idKey] || {}),
      ...updates,
      revision: `${Date.now()}:${Math.random()}`,
      save_state: 'pending',
      updated_at: new Date().toISOString()
    };
    localStorage.setItem(overrideStorageKey(), JSON.stringify(overrides));
  } catch (e) {
    console.error('Failed to save local status override:', e);
  }
}

function removeLocalStatusOverride(jobId, storageKey = overrideStorageKey()) {
  try {
    const overrides = JSON.parse(localStorage.getItem(storageKey) || '{}');
    delete overrides[String(jobId)];
    localStorage.setItem(storageKey, JSON.stringify(overrides));
  } catch (e) {}
}

const pendingStatusWrites = new Map();

function renderNoteSaveState(jobId) {
  const el = document.getElementById(`note-save-${jobId}`);
  if (!el) return;
  const ov = getLocalStatusOverrides()[String(jobId)];
  const state = ov ? (ov.save_state || 'pending') : 'saved';
  el.textContent = state === 'failed' ? 'Failed - retry' : state === 'pending' ? 'Pending' : 'Saved';
  el.dataset.state = state;
  el.disabled = state !== 'failed';
}

function flushJobOverride(jobId, token = currentSessionToken) {
  const storageKey = overrideStorageKey(token);
  const key = `${storageKey}:${jobId}`;
  if (pendingStatusWrites.has(key)) return pendingStatusWrites.get(key);
  const task = (async () => {
    while (token === currentSessionToken) {
      const ov = JSON.parse(localStorage.getItem(storageKey) || '{}')[String(jobId)];
      if (!ov) return true;
      if (ov.save_state === 'failed') {
        const overrides = JSON.parse(localStorage.getItem(storageKey) || '{}');
        overrides[String(jobId)].save_state = 'pending';
        localStorage.setItem(storageKey, JSON.stringify(overrides));
        if (token === currentSessionToken) renderNoteSaveState(jobId);
      }
      const payload = {};
      for (const field of ['status', 'notes', 'stage', 'follow_up_date', 'application_handling']) {
        if (ov[field] !== undefined && ov[field] !== null) payload[field] = ov[field];
      }
      try {
        const res = await window.fetch(`/api/jobs/${jobId}/status`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok || !(await res.json()).success) throw new Error('Save failed');
        const latest = JSON.parse(localStorage.getItem(storageKey) || '{}')[String(jobId)];
        if (latest && latest.revision === ov.revision) removeLocalStatusOverride(jobId, storageKey);
        if (token === currentSessionToken) renderNoteSaveState(jobId);
      } catch (_) {
        const latest = JSON.parse(localStorage.getItem(storageKey) || '{}');
        if (latest[String(jobId)]) {
          latest[String(jobId)].save_state = 'failed';
          localStorage.setItem(storageKey, JSON.stringify(latest));
        }
        if (token === currentSessionToken) renderNoteSaveState(jobId);
        return false;
      }
    }
    return false;
  })();
  const tracked = task.finally(() => pendingStatusWrites.delete(key));
  pendingStatusWrites.set(key, tracked);
  return tracked;
}

async function syncLocalOverridesToServer() {
  if (!currentUserRole || !currentSessionToken) return;
  const token = currentSessionToken;
  for (const id of Object.keys(getLocalStatusOverrides())) {
    if (token !== currentSessionToken) return;
    await flushJobOverride(id, token);
  }
}

document.addEventListener('visibilitychange', () => {
  startTelemetryPolling();
  if (document.visibilityState === 'visible') {
    syncLocalOverridesToServer();
    flushPendingSettings();
    loadStats();
  }
});

window.addEventListener('online', () => {
  syncLocalOverridesToServer();
  flushPendingSettings();
  if (typeof invalidateStaleQueryCaches === 'function') {
    invalidateStaleQueryCaches().then(() => {
      loadStats();
      loadJobs({ bypassCache: true });
    });
  } else {
    loadStats();
    loadJobs({ bypassCache: true });
  }
});

async function checkAuthStatus() {
  try {
    const res = await originalFetch('/api/auth/status');
    if (!res.ok) {
      currentUserRole = null;
      updateAuthUI();
      return false;
    }
    const data = await res.json();
    if (data.authenticated) {
      currentUserRole = data.role;
      currentSessionToken = clientSessionKey(data.role, data.guest_id || 'louis_admin');
      if (currentUserRole === 'guest') {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('job_accel_') && !key.includes(':guest:')) localStorage.removeItem(key);
        }
      }
      updateAuthUI();
      return true;
    }
    currentUserRole = null;
    updateAuthUI();
    return false;
  } catch (err) {
    currentUserRole = null;
    updateAuthUI();
    return false;
  }
}

function updateAuthUI() {
  document.body.classList.toggle('guest-mode', currentUserRole === 'guest');
  updateBackToTop();
  const pill = document.getElementById('auth-mode-pill');
  const pillText = document.getElementById('auth-pill-text');
  const btn2fa = document.getElementById('btn-2fa-setup');
  const btnAction = document.getElementById('btn-auth-action');
  const actionText = document.getElementById('auth-action-text');

  const syncBtn = document.getElementById('sync-btn');
  const syncTxt = document.getElementById('sync-text');
  const digestBtn = document.getElementById('btn-daily-digest');

  if (currentUserRole === 'admin') {
    if (pill) {
      pill.className = 'auth-pill admin-pill';
      pill.title = 'Admin session active — master database (data/jobs.db) unlocked';
    }
    if (pillText) pillText.textContent = 'Admin';
    if (btn2fa) btn2fa.style.display = 'inline-flex';
    if (actionText) actionText.textContent = 'Logout';
    if (btnAction) {
      btnAction.title = 'Log out from Admin session & lock workstation';
      btnAction.className = 'btn-logout';
    }
    if (syncBtn) {
      syncBtn.title = 'Search connected job sites for recent postings';
      syncBtn.classList.remove('btn-locked');
    }
    if (syncTxt) syncTxt.textContent = 'Sync Job Sites';
    if (digestBtn) digestBtn.style.opacity = '1';
    document.querySelectorAll('.media-btn').forEach(b => b.classList.remove('btn-locked'));
  } else if (currentUserRole === 'guest') {
    if (pill) {
      pill.className = 'auth-pill guest-pill';
      pill.title = 'Guest Sandbox active — private temporary database in use';
    }
    if (pillText) pillText.textContent = 'Guest Sandbox';
    if (btn2fa) btn2fa.style.display = 'none';
    if (actionText) actionText.textContent = 'Exit';
    if (btnAction) {
      btnAction.title = 'Exit Guest Sandbox';
      btnAction.className = 'btn-logout';
    }
    if (syncBtn) {
      syncBtn.title = '🔒 Only Admin can harvest and add new data to the system.';
      syncBtn.classList.add('btn-locked');
    }
    if (syncTxt) syncTxt.textContent = 'Sync (Admin Only)';
    if (digestBtn) digestBtn.style.opacity = '0.5';
    document.querySelectorAll('.media-btn').forEach(b => b.classList.add('btn-locked'));
  } else {
    if (pill) pill.className = 'auth-pill';
    if (pillText) pillText.textContent = 'Locked';
    if (btn2fa) btn2fa.style.display = 'none';
    if (actionText) actionText.textContent = 'Unlock';
  }
}


function showAuthGate() {
  const modal = document.getElementById('auth-gate-modal');
  if (modal) {
    modal.style.display = 'flex';
    const errBox = document.getElementById('auth-error-msg');
    if (errBox) errBox.style.display = 'none';
    setTimeout(() => {
      const pwd = document.getElementById('admin-password');
      if (pwd) {
        pwd.focus();
        pwd.select();
      }
    }, 120);
  }
}

function hideAuthGate() {
  const modal = document.getElementById('auth-gate-modal');
  if (modal) {
    modal.style.display = 'none';
  }
}

function switchAuthTab(tab) {
  const tabAdmin = document.getElementById('tab-admin');
  const tabGuest = document.getElementById('tab-guest');
  const panelAdmin = document.getElementById('auth-panel-admin');
  const panelGuest = document.getElementById('auth-panel-guest');
  const errBox = document.getElementById('auth-error-msg');
  if (errBox) errBox.style.display = 'none';

  if (tab === 'admin') {
    tabAdmin?.classList.add('active');
    tabGuest?.classList.remove('active');
    if (panelAdmin) panelAdmin.style.display = 'flex';
    if (panelGuest) panelGuest.style.display = 'none';
    const pwd = document.getElementById('admin-password');
    if (pwd) { pwd.focus(); pwd.select(); }
  } else {
    tabGuest?.classList.add('active');
    tabAdmin?.classList.remove('active');
    if (panelGuest) panelGuest.style.display = 'flex';
    if (panelAdmin) panelAdmin.style.display = 'none';
  }
}

function handleAdminLoginKeyDown(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    submitAdminLogin();
  }
}

function togglePasswordVisibility() {
  const pwd = document.getElementById('admin-password');
  const icon = document.getElementById('eye-icon');
  if (!pwd) return;
  if (pwd.type === 'password') {
    pwd.type = 'text';
    if (icon) {
      icon.innerHTML = `
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
        <line x1="1" y1="1" x2="23" y2="23"/>
      `;
    }
  } else {
    pwd.type = 'password';
    if (icon) {
      icon.innerHTML = `
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
        <circle cx="12" cy="12" r="3"/>
      `;
    }
  }
}

async function submitAdminLogin() {
  const usernameInput = document.getElementById('admin-username');
  const passwordInput = document.getElementById('admin-password');
  const btn = document.getElementById('btn-unlock-admin');
  const errBox = document.getElementById('auth-error-msg');

  const username = usernameInput ? usernameInput.value.trim().toLowerCase() : '';
  const password = passwordInput ? passwordInput.value.trim() : '';

  if (!username) {
    if (errBox) {
      errBox.textContent = 'Please enter your username.';
      errBox.style.display = 'block';
    }
    usernameInput?.focus();
    return;
  }

  if (!password) {
    if (errBox) {
      errBox.textContent = 'Please enter your password.';
      errBox.style.display = 'block';
    }
    passwordInput?.focus();
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="loading-spinner" style="width:14px;height:14px;border-width:2px;margin-right:6px;"></span> Signing in...`;
  }
  if (errBox) errBox.style.display = 'none';

  try {
    const res = await originalFetch('/api/auth/login-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      if (passwordInput) passwordInput.value = '';
      currentUserRole = 'admin';
      currentSessionToken = clientSessionKey('admin', 'louis_admin');
      hideAuthGate();
      updateAuthUI();
      showToast('👑 Welcome back! Master database unlocked.');
      await bootstrapDashboard();
    } else {
      if (errBox) {
        errBox.textContent = data.error || 'Invalid username or password.';
        errBox.style.display = 'block';
      }
      passwordInput?.select();
      passwordInput?.focus();
    }
  } catch (err) {
    if (errBox) {
      errBox.textContent = `Connection error: ${err.message}`;
      errBox.style.display = 'block';
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `
        <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
        </svg>
        <span>Sign In as Admin</span>
      `;
    }
  }
}


async function submitGuestAccess() {
  const passwordInput = document.getElementById('admin-password');
  if (passwordInput) passwordInput.value = '';
  clearPrivateWorkspaceUI();
  currentStatus = 'new';
  currentViewMode = 'tech';
  currentRole = 'All';
  viewFilters = {};
  const btn = document.getElementById('btn-enter-guest');
  if (btn) btn.disabled = true;
  try {
    const res = await originalFetch('/api/auth/login-guest', { method: 'POST' });
    const data = await res.json();
    if (res.ok && data.success) {
      clearLocalWorkspaceData();
      currentUserRole = 'guest';
      currentSessionToken = clientSessionKey('guest', data.guest_id);
      hideAuthGate();
      updateAuthUI();
      showToast('Guest demo ready. These are sample opportunities only.');
      await bootstrapDashboard();
    } else {
      showToast('Could not initialize sandbox: ' + (data.error || 'Unknown error'));
    }
  } catch (err) {
    showToast(`Error initializing guest workspace: ${err.message}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function resetGuestSandbox() {
  if (!confirm('Are you sure you want to reset your Guest Sandbox? This will re-initialize your temporary database with clean demo opportunities.')) {
    return;
  }
  try {
    const res = await fetch('/api/auth/reset-sandbox', { method: 'POST' });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('Guest Sandbox re-initialized to clean state.');
      await loadStats();
      await loadJobs();
    } else {
      showToast(data.error || 'Reset error');
    }
  } catch (err) {
    showToast(`Reset error: ${err.message}`);
  }
}

async function lockSession() {
  const passwordInput = document.getElementById('admin-password');
  if (passwordInput) passwordInput.value = '';
  clearPrivateWorkspaceUI();
  try {
    await originalFetch('/api/auth/logout', { method: 'POST' });
  } catch (e) {}
  clearLocalWorkspaceData();
  currentSessionToken = '';
  currentUserRole = null;
  startTelemetryPolling();
  syncCompletionPending = false;
  stopSyncIndicator();
  document.getElementById('telemetry-log-stream').textContent = 'Sign in to view sync activity.';
  isDashboardBootstrapped = false;
  jobsList = [];
  loadJobsSequence++;
  updateAuthUI();
  showAuthGate();
  showToast('Dashboard locked.');
}

function handleAuthAction() {
  if (currentUserRole === 'admin') {
    lockSession();
  } else {
    switchAuthTab('admin');
    showAuthGate();
  }
}

function clearLocalWorkspaceData() {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('job_accel_')) localStorage.removeItem(key);
  }
}

function clearPrivateWorkspaceUI() {
  if (typeof gmailListController !== 'undefined' && gmailListController) gmailListController.abort();
  gmailMessages = [];
  currentViewerMessageId = null;
  for (const id of ['gmail-messages-feed', 'gmail-viewer-content', 'gmail-stats-strip', 'proxy-list-input', 'proxy-test-results']) {
    const element = document.getElementById(id);
    if (element) {
      if ('value' in element) element.value = '';
      else element.replaceChildren();
    }
  }
  for (const id of ['gmail-hub-container', 'gmail-message-modal', 'proxy-modal', 'settings-modal', 'portfolio-views-modal']) {
    const element = document.getElementById(id);
    if (element) element.style.display = 'none';
  }
}

async function bootstrapDashboard() {
  await Promise.all([loadAllUserSettings(), hydrateMemoryCacheFromIDB()]);
  flushPendingSettings();
  if (currentUserRole === 'admin') startTelemetryPolling();
  if (isDashboardBootstrapped) {
    await Promise.all([loadStats(), loadJobs()]);
    return;
  }
  isDashboardBootstrapped = true;
  renderSkillChips();
  updateActiveSkillsBadge();
  const isTelemetryCollapsed = localStorage.getItem('job_accel_telemetry_collapsed') !== '0';
  toggleTelemetryCollapse(isTelemetryCollapsed);
  if (currentUserRole === 'admin') loadPortfolioViews();
  await Promise.all([loadStats(), loadJobs()]);
  if (currentUserRole === 'admin' && new URLSearchParams(location.search).get('view') === 'gmail') {
    setStatus('gmail', document.querySelector('.status-tab[data-val="gmail"]'));
  }
}

// Lifecycle Bootstrap
document.addEventListener('DOMContentLoaded', async () => {
  const isAuthenticated = await checkAuthStatus();
  if (isAuthenticated) {
    hideAuthGate();
    await bootstrapDashboard();
  } else {
    showAuthGate();
  }
  setupKeyboardNavigation();
});


const viewFilterKeys = new Set(['date_filter', 'role', 'experience_levels', 'platform', 'remote_only', 'bulacan_mode', 'bulacan_include_qc', 'hide_senior', 'has_salary_only', 'filter_skills_only']);
function filterViewKey() { return currentViewMode === 'va' ? 'va' : currentStatus; }
function rememberViewFilters() {
  const appFilterVal = document.getElementById('application-filter')?.value || 'all';
    const tagFilterVal = document.getElementById('tag-filter')?.value || 'all';
  viewFilters[filterViewKey()] = { date: currentDateFilter, role: currentRole, level: currentLevel,
    platform: currentPlatform, remote: remoteOnly, bulacan: bulacanMode, bulacanQC: bulacanIncludeQC, senior: hideSenior, salary: hasSalaryOnly,
    skills: filterBySkillsOnly, search: searchQuery, application: appFilterVal, tag: document.getElementById('tag-filter')?.value || 'all' };
  persistSetting('view_filters', JSON.stringify(viewFilters));
}
function restoreViewFilters() {
  const f = viewFilters[filterViewKey()] || {};
  currentDateFilter = f.date || (['saved', 'applied'].includes(currentStatus) ? 'all' : '7days');
  currentRole = f.role || 'All'; currentLevel = f.level || 'All';
  selectedLevels = new Set(currentLevel.split(',')); currentPlatform = f.platform || 'All';
  remoteOnly = Boolean(f.remote); bulacanMode = Boolean(f.bulacan); bulacanIncludeQC = Boolean(f.bulacanQC); hideSenior = Boolean(f.senior);
  hasSalaryOnly = Boolean(f.salary); filterBySkillsOnly = Boolean(f.skills);
  searchQuery = f.search || '';
  const input = document.getElementById('search-input');
  if (input) input.value = searchQuery;
  const appSelect = document.getElementById('application-filter');
  if (appSelect) appSelect.value = f.application || 'all';
    const tagSelect = document.getElementById('tag-filter');
    if (tagSelect) tagSelect.value = currentViewMode === 'tech' && currentStatus === 'saved' ? (f.tag || 'all') : 'all';
}

// Universal persistence helper (saves to both localStorage & server SQLite)
let settingWriteQueue = Promise.resolve();
let settingRetryTimer = null;
const SETTINGS_TIMEOUT_MS = 10000;

function pendingSettingsKey(token = currentSessionToken) {
  return `${overrideStorageKey(token)}:settings`;
}
function pendingSettings(token = currentSessionToken) {
  try { return JSON.parse(localStorage.getItem(pendingSettingsKey(token)) || '{}'); }
  catch (_) { return {}; }
}

async function sendSettings(body, token) {
  const controller = new AbortController();
  let timeout;
  try {
    return await Promise.race([
      fetch('/api/settings', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: controller.signal }),
      new Promise((_, reject) => {
        timeout = setTimeout(() => { controller.abort(); reject(new Error('Settings save timed out')); }, SETTINGS_TIMEOUT_MS);
      })
    ]);
  } finally { clearTimeout(timeout); }
}

function flushPendingSettings(token = currentSessionToken) {
  settingWriteQueue = settingWriteQueue.catch(() => {}).then(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (token !== currentSessionToken || !currentUserRole) return;
      const snapshot = pendingSettings(token);
      if (!Object.keys(snapshot).length) return;
      const body = { __revisions: {} };
      for (const [key, entry] of Object.entries(snapshot)) {
        body[key] = entry.value;
        body.__revisions[key] = entry.revision;
      }
      try {
        const response = await sendSettings(body, token);
        if (!response.ok) throw new Error(`Settings save failed (${response.status})`);
        const latest = pendingSettings(token);
        for (const [key, entry] of Object.entries(snapshot)) {
          if (latest[key]?.revision === entry.revision) delete latest[key];
        }
        localStorage.setItem(pendingSettingsKey(token), JSON.stringify(latest));
      } catch (error) { console.warn('Settings remain pending:', error.message); }
    }
    if (token === currentSessionToken && currentUserRole && Object.keys(pendingSettings(token)).length) {
      clearTimeout(settingRetryTimer);
      settingRetryTimer = setTimeout(() => flushPendingSettings(token), 5000);
    }
  });
  return settingWriteQueue;
}

function persistSetting(key, value) {
  if (viewFilterKeys.has(key)) rememberViewFilters();
  try {
    const token = currentSessionToken;
    if (currentUserRole !== 'guest') localStorage.setItem('job_accel_' + key, String(value));
    const pending = pendingSettings(token);
    const clockKey = `${pendingSettingsKey(token)}:revision`;
    const revision = Math.max(Date.now() * 1000, Number(localStorage.getItem(clockKey) || 0) + 1);
    localStorage.setItem(clockKey, String(revision));
    pending[key] = { value: String(value), revision };
    localStorage.setItem(pendingSettingsKey(token), JSON.stringify(pending));
    flushPendingSettings(token);
  } catch (error) { console.warn('Could not queue setting:', error); }
}

// Load persistent user settings and filter toggle states from server SQLite (with localStorage fallback)
async function loadAllUserSettings() {
  const roleAtStart = currentUserRole;
  const tokenAtStart = currentSessionToken;
  let settings = {};

  // 1. Immediate hydration from localStorage to prevent visual flicker
  try {
    if (currentUserRole === 'guest') throw new Error('Guest uses demo settings');
    settings = {
      target_stack: localStorage.getItem('job_accel_target_stack') || localStorage.getItem('job_accel_user_stack') || CANDIDATE_DEFAULT_STACK,
      filter_skills_only: localStorage.getItem('job_accel_filter_skills_only'),
      has_salary_only: localStorage.getItem('job_accel_has_salary_only'),
      remote_only: localStorage.getItem('job_accel_remote_only'),
      hide_senior: localStorage.getItem('job_accel_hide_senior'),
      date_filter: localStorage.getItem('job_accel_date_filter'),
      role: localStorage.getItem('job_accel_role'),
      experience_levels: localStorage.getItem('job_accel_experience_levels'),
      view_filters: localStorage.getItem('job_accel_view_filters'),
      status: localStorage.getItem('job_accel_status'),
      auto_sync_enabled: localStorage.getItem('job_accel_auto_sync_enabled'),
      proxy_mode: localStorage.getItem('job_accel_proxy_mode'),
      custom_presets: localStorage.getItem('job_accel_custom_presets')
    };
  } catch (e) {}

  // 2. Fetch authoritative settings from server SQLite
  try {
    const res = await fetch('/api/settings');
    if (res.ok) {
      const serverSettings = await res.json();
      if (serverSettings && typeof serverSettings === 'object') {
        settings = { ...settings, ...serverSettings };
      }
    }
  } catch (err) {
    console.warn('Could not load settings from server SQLite, using localStorage fallback:', err);
  }

  if (roleAtStart !== currentUserRole || tokenAtStart !== currentSessionToken) return;

  for (const [key, entry] of Object.entries(pendingSettings())) settings[key] = entry.value;

  // 3. Hydrate state variables
  if (settings.target_stack && settings.target_stack.trim()) {
    userStack = settings.target_stack.trim();
  } else {
    userStack = currentUserRole === 'guest' ? 'Kotlin, React, JavaScript' : CANDIDATE_DEFAULT_STACK;
  }
  if (currentUserRole !== 'guest') {
    localStorage.setItem('job_accel_target_stack', userStack);
    localStorage.setItem('job_accel_user_stack', userStack);
  }

  const stackInput = document.getElementById('user-stack-input');
  if (stackInput) stackInput.value = userStack;

  // On/off filter toggles
  if (settings.filter_skills_only !== undefined && settings.filter_skills_only !== null) {
    filterBySkillsOnly = settings.filter_skills_only === '1' || settings.filter_skills_only === true || settings.filter_skills_only === 'true';
  }
  if (settings.has_salary_only !== undefined && settings.has_salary_only !== null) {
    hasSalaryOnly = settings.has_salary_only === '1' || settings.has_salary_only === true || settings.has_salary_only === 'true';
  }
  if (settings.remote_only !== undefined && settings.remote_only !== null) {
    remoteOnly = settings.remote_only === '1' || settings.remote_only === true || settings.remote_only === 'true';
  }
  if (settings.bulacan_mode !== undefined && settings.bulacan_mode !== null) {
    bulacanMode = settings.bulacan_mode === '1' || settings.bulacan_mode === true || settings.bulacan_mode === 'true';
  }
  if (settings.bulacan_include_qc !== undefined && settings.bulacan_include_qc !== null) {
    bulacanIncludeQC = settings.bulacan_include_qc === '1' || settings.bulacan_include_qc === true || settings.bulacan_include_qc === 'true';
  }
  if (settings.hide_senior !== undefined && settings.hide_senior !== null) {
    hideSenior = settings.hide_senior === '1' || settings.hide_senior === true || settings.hide_senior === 'true';
  }
  if (settings.va_training_enabled !== undefined && settings.va_training_enabled !== null) {
    vaTrainingEnabled = settings.va_training_enabled === '1' || settings.va_training_enabled === true || settings.va_training_enabled === 'true';
  }
  if (settings.auto_sync_enabled !== undefined && settings.auto_sync_enabled !== null) {
    autoSyncEnabled = settings.auto_sync_enabled === '1' || settings.auto_sync_enabled === true || settings.auto_sync_enabled === 'true';
  }

  if (settings.date_filter) {
    currentDateFilter = settings.date_filter;
  }
  if (settings.role && settings.role !== 'Virtual Assistant') {
    currentRole = settings.role;
  } else {
    const tagSelect = document.getElementById('tag-filter'); if (tagSelect) tagSelect.value = 'all';
  currentRole = 'All';
  }
  if (settings.platform) {
    currentPlatform = settings.platform;
  }
  if (settings.status === 'va') {
    currentViewMode = 'tech';
    currentStatus = 'new';
    currentRole = 'Virtual Assistant';
  } else if (settings.status && settings.status !== 'bulacan') {
    currentStatus = settings.status;
  }

  if (settings.experience_levels) {
    const levels = settings.experience_levels.split(',').map(s => s.trim()).filter(Boolean);
    if (levels.length > 0) {
      selectedLevels = new Set(levels);
      currentLevel = selectedLevels.has('All') ? 'All' : Array.from(selectedLevels).join(',');
    }
  }

  try { viewFilters = JSON.parse(settings.view_filters || '{}'); } catch (_) { viewFilters = {}; }
  if (!viewFilters || typeof viewFilters !== 'object' || Array.isArray(viewFilters)) viewFilters = {};
  restoreViewFilters();
  if (typeof hydrateCustomPresets === 'function') hydrateCustomPresets(settings.custom_presets);
  // 4. Update UI elements to reflect restored toggles & selections
  syncFilterControlsUI();
}

function syncFilterControlsUI() {
  const salaryCb = document.getElementById('salary-only-checkbox');
  if (salaryCb) salaryCb.checked = hasSalaryOnly;

  const remoteCb = document.getElementById('remote-only-checkbox');
  if (remoteCb) remoteCb.checked = remoteOnly;

  const bulacanBtn = document.getElementById('bulacan-mode-btn');
  if (bulacanBtn) {
    bulacanBtn.classList.toggle('active', bulacanMode);
    bulacanBtn.setAttribute('aria-pressed', String(bulacanMode));
  }
  const bulacanQcBtn = document.getElementById('bulacan-qc-toggle');
  if (bulacanQcBtn) {
    bulacanQcBtn.hidden = !bulacanMode;
    bulacanQcBtn.classList.toggle('active', bulacanIncludeQC);
    bulacanQcBtn.setAttribute('aria-pressed', String(bulacanIncludeQC));
  }
  window.bulacanIncludeQC = bulacanIncludeQC;
  if (typeof document !== 'undefined' && document.body && document.body.classList) {
    document.body.classList.toggle('is-bulacan-mode', bulacanMode);
  }
  const bulacanSwitch = document.getElementById('bulacan-source-switch');
  if (bulacanSwitch) bulacanSwitch.hidden = !bulacanMode;
  const bJobsBtn = document.getElementById('btn-bulacan-view-jobs');
  const bCoBtn = document.getElementById('btn-bulacan-view-companies');
  const bAddBtn = document.getElementById('btn-bulacan-add-company');
  if (bJobsBtn) {
    bJobsBtn.classList.toggle('active', bulacanSubView === 'jobs');
    bJobsBtn.setAttribute('aria-pressed', String(bulacanSubView === 'jobs'));
  }
  if (bCoBtn) {
    bCoBtn.classList.toggle('active', bulacanSubView === 'companies');
    bCoBtn.setAttribute('aria-pressed', String(bulacanSubView === 'companies'));
  }
  if (bAddBtn) bAddBtn.hidden = !(bulacanMode && bulacanSubView === 'companies');

  const seniorCb = document.getElementById('hide-senior-checkbox');
  if (seniorCb) seniorCb.checked = hideSenior;

  const skillsCb = document.getElementById('skills-only-checkbox');
  if (skillsCb) skillsCb.checked = filterBySkillsOnly;

  const vaTrainingCb = document.getElementById('va-training-checkbox');
  if (vaTrainingCb) vaTrainingCb.checked = vaTrainingEnabled;
  const vaTrainingBtn = document.getElementById('toggle-va-training-btn');
  if (vaTrainingBtn) {
    vaTrainingBtn.classList.toggle('va-active', vaTrainingEnabled);
  }
  const autoSyncCb = document.getElementById('auto-sync-checkbox');
  if (autoSyncCb) autoSyncCb.checked = autoSyncEnabled;
  const settingsAutoSyncCb = document.getElementById('settings-auto-sync-checkbox');
  if (settingsAutoSyncCb) settingsAutoSyncCb.checked = autoSyncEnabled;

  const appFilterSelect = document.getElementById('application-filter');
  if (appFilterSelect) {
    const f = viewFilters[filterViewKey()] || {};
    appFilterSelect.value = f.application || 'all';
  }

  updateFilterButtonState();

  // Status navigation tabs
  document.querySelectorAll('.status-nav .status-tab').forEach(tab => {
    const val = tab.getAttribute('data-val');
    tab.classList.toggle('active', val === currentStatus);
  });

  // Category controls can also leave the dedicated remote VA feed.
  const roleGroupCell = document.getElementById('role-group')?.closest('.filter-cell');
  if (roleGroupCell) {
    roleGroupCell.style.opacity = '1';
    roleGroupCell.style.pointerEvents = 'auto';
  }

  // Date filter chips
  document.querySelectorAll('#date-group .filter-chip').forEach(chip => {
    const val = chip.getAttribute('data-val');
    chip.classList.toggle('active', val === currentDateFilter);
  });

  // Role focus chips
  syncRoleControls();

  const platformSelect = document.getElementById('platform-select');
  if (platformSelect) {
    if ([...platformSelect.options].some(option => option.value === currentPlatform)) {
      platformSelect.value = currentPlatform;
    } else {
      currentPlatform = 'All';
      platformSelect.value = 'All';
    }
  }

  // Seniority chips
  document.querySelectorAll('#level-group .filter-chip').forEach(chip => {
    const val = chip.getAttribute('data-val');
    chip.classList.toggle('active', selectedLevels.has(val));
  });
  if (typeof syncFilterDeckCollapseUI === 'function') syncFilterDeckCollapseUI();
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof syncWorkspaceModesUI === 'function') syncWorkspaceModesUI();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
}

// Backward-compatible alias
async function loadStackSettings() {
  return loadAllUserSettings();
}

// Load stats from server
let gmailBadgeUpdatedAt = 0;

async function loadStats() {
  const roleAtStart = currentUserRole;
  const tokenAtStart = currentSessionToken;
  try {
    const statsParams = new URLSearchParams();
    if (bulacanMode) {
      statsParams.set('bulacan_mode', '1');
      if (bulacanIncludeQC) statsParams.set('bulacan_include_qc', '1');
    }
    const statsQs = statsParams.toString();
    const res = await fetch(statsQs ? `/api/stats?${statsQs}` : '/api/stats');
    const data = await res.json();
    if (roleAtStart !== currentUserRole || tokenAtStart !== currentSessionToken) return;
    currentStats = data;

    const setNum = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val || 0;
    };

    setNum('stat-new', data.new);
    setNum('stat-saved', data.saved);
    setNum('stat-applied', data.applied);
    setNum('stat-ignored', data.ignored);
    setNum('stat-va', data.va);

    renderPipelineSummary(data.by_stage || {});

    // Sync Gmail Hub count in nav
    const gmailNavBadge = document.getElementById('stat-gmail');
    if (currentUserRole === 'admin' && gmailNavBadge && Date.now() - gmailBadgeUpdatedAt > 300000) {
      gmailBadgeUpdatedAt = Date.now();
      fetch('/api/gmail/messages?summary=1')
        .then(r => r.json())
        .then(gdata => {
          if (currentUserRole !== 'admin' || tokenAtStart !== currentSessionToken) return;
          if (gdata && gdata.stats && typeof gdata.stats.total !== 'undefined') {
            gmailNavBadge.textContent = gdata.stats.unread || 0;
          }
        })
        .catch(() => {});
    }
  } catch (err) {
    console.error('Failed to load telemetry stats:', err);
  }
}

// Render pipeline summary badges in the Applications hub header
function renderPipelineSummary(byStage) {
  const container = document.getElementById('pipeline-stages-summary');
  if (!container) return;
  latestByStage = byStage || {};
  const totalApplied = Object.values(latestByStage).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
  const isAllActive = (!currentPipelineStage || currentPipelineStage === 'All') ? 'active' : '';

  let html = `
    <div class="stage-stat-pill stage-all clickable ${isAllActive}" data-stage-key="All" onclick="setPipelineStageFilter('All')" title="Show all applied jobs regardless of stage">
      <span class="stage-stat-label">All Stages</span>
      <span class="stage-stat-num">${totalApplied}</span>
    </div>
  `;

  html += PIPELINE_STAGES.map(s => {
    const count = latestByStage[s.key] || 0;
    const isActive = (currentPipelineStage === s.key || (currentPipelineStage === 'screening' && s.key === 'hr_screening')) ? 'active' : '';
    return `
      <div class="stage-stat-pill stage-${s.key} clickable ${isActive}" data-stage-key="${s.key}" onclick="setPipelineStageFilter('${s.key}')" title="Filter to ${s.label}">
        <span class="stage-stat-label">${s.label}</span>
        <span class="stage-stat-num">${count}</span>
      </div>
    `;
  }).join('');

  container.innerHTML = html;
}

function handlePipelineStageFilterChange(elem) {
  if (!elem) return;
  setPipelineStageFilter(elem.value);
}

function setPipelineStageFilter(stageKey) {
  currentPipelineStage = stageKey || 'All';
  const select = document.getElementById('pipeline-stage-filter');
  if (select && select.value !== currentPipelineStage) {
    select.value = currentPipelineStage;
  }
  renderPipelineSummary(latestByStage);
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

// Drawer Toggle
function toggleStackDrawer() {
  const drawer = document.getElementById('stack-drawer');
  if (!drawer) return;
  if (drawer.style.display === 'none' || !drawer.style.display) {
    drawer.style.display = 'block';
    renderSkillMatrix();
    const input = document.getElementById('manual-keyword-input');
    if (input) setTimeout(() => input.focus(), 60);
  } else {
    drawer.style.display = 'none';
  }
}

function updateActiveSkillsBadge() {
  const active = getActiveSkills();
  const headerBadge = document.getElementById('active-skills-count');
  if (headerBadge) {
    headerBadge.textContent = active.length;
  }
  const drawerBadge = document.getElementById('matrix-active-count-badge');
  if (drawerBadge) {
    drawerBadge.textContent = `${active.length} Active`;
  }
  const setStack = document.getElementById('settings-stack-count');
  if (setStack) {
    setStack.textContent = `${active.length} Active`;
  }
}

// Load jobs with current filters
let loadJobsSequence = 0;
let activeJobsController = null;
const FEED_BATCH_SIZE = 20;
const serverQueryCache = new Map();
const serverQueryCacheComplete = new Set();
const serverQueryCacheMeta = new Map();
const MAX_QUERY_CACHE_ENTRIES = 25;
const MAX_QUERY_CACHE_ROWS = 8000;
let loadingIndicatorTimer = null;
let tabPrefetchTimer = null;
const inflightPrefetchKeys = new Set();
let feedQueryParamsString = '';
let feedQueryKey = '';
let feedRawJobs = [];
let feedNextOffset = 0;
let feedHasMore = false;
let feedTotalMatches = 0;
let feedLoadingMore = false;

// --------------------------------------------------------------------------
// INDEXEDDB LOCAL QUERY CACHE & PERSISTENCE ENGINE
// Instant local view (<50ms) + Stale-While-Revalidate + Rolling Window Pruning
// --------------------------------------------------------------------------
const IDB_CACHE_NAME = 'job_accel_cache_v1';
const IDB_CACHE_STORE = 'query_cache';
const IDB_CACHE_VERSION = 1;
const IDB_MAX_AGE_DAYS = 14;
const IDB_MAX_ENTRIES = 40;

let idbCachePromise = null;

function getIDBCache() {
  if (idbCachePromise) return idbCachePromise;
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }
  idbCachePromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_CACHE_NAME, IDB_CACHE_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_CACHE_STORE)) {
          const store = db.createObjectStore(IDB_CACHE_STORE, { keyPath: 'queryKey' });
          store.createIndex('updated_at', 'updated_at', { unique: false });
        }
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbCachePromise;
}

async function getCachedQueryFromIDB(queryKey) {
  const db = await getIDBCache();
  if (!db || !queryKey) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_CACHE_STORE, 'readonly');
      const store = tx.objectStore(IDB_CACHE_STORE);
      const req = store.get(queryKey);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function persistQueryToIDB(queryKey, jobs, complete, meta) {
  const db = await getIDBCache();
  if (!db || !Array.isArray(jobs) || !queryKey) return;
  try {
    const tx = db.transaction(IDB_CACHE_STORE, 'readwrite');
    const store = tx.objectStore(IDB_CACHE_STORE);
    store.put({
      queryKey,
      jobs,
      complete: Boolean(complete),
      meta: meta ? { ...meta } : null,
      updated_at: Date.now()
    });
    tx.oncomplete = () => {
      pruneOldIDBQueries();
    };
  } catch {}
}

async function pruneOldIDBQueries() {
  const db = await getIDBCache();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_CACHE_STORE, 'readwrite');
    const store = tx.objectStore(IDB_CACHE_STORE);
    const index = store.index('updated_at');
    const cutoff = Date.now() - (IDB_MAX_AGE_DAYS * 24 * 60 * 60 * 1000);
    const req = index.openCursor();
    const nonProtected = [];

    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        const item = cursor.value;
        const isProtected = item.queryKey && (item.queryKey.includes('status=saved') || item.queryKey.includes('status=applied'));
        if (!isProtected) {
          if (item.updated_at < cutoff) {
            cursor.delete();
          } else {
            nonProtected.push({ key: item.queryKey, updated_at: item.updated_at });
          }
        }
        cursor.continue();
      } else {
        if (nonProtected.length > IDB_MAX_ENTRIES) {
          nonProtected.sort((a, b) => a.updated_at - b.updated_at);
          const toDelete = nonProtected.slice(0, nonProtected.length - IDB_MAX_ENTRIES);
          for (const entry of toDelete) {
            store.delete(entry.key);
          }
        }
      }
    };
  } catch {}
}

async function hydrateMemoryCacheFromIDB() {
  const db = await getIDBCache();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_CACHE_STORE, 'readonly');
      const store = tx.objectStore(IDB_CACHE_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = req.result;
        if (Array.isArray(records)) {
          for (const r of records) {
            if (r && r.queryKey && Array.isArray(r.jobs)) {
              cacheServerQuery(r.queryKey, r.jobs, r.complete, r.meta, false);
            }
          }
        }
        resolve();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function isProtectedCacheKey(queryKey) {
  return Boolean(queryKey && (queryKey.includes('status=saved') || queryKey.includes('status=applied')));
}

async function invalidateStaleQueryCaches({ includeProtected = false } = {}) {
  for (const key of Array.from(serverQueryCache.keys())) {
    if (!includeProtected && isProtectedCacheKey(key)) continue;
    serverQueryCache.delete(key);
    serverQueryCacheComplete.delete(key);
    serverQueryCacheMeta.delete(key);
  }
  const db = await getIDBCache();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(IDB_CACHE_STORE);
      if (includeProtected) {
        store.clear();
      } else {
        const req = store.openCursor();
        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) return;
          if (!isProtectedCacheKey(cursor.value?.queryKey)) {
            cursor.delete();
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function cacheServerQuery(queryKey, jobs, complete, meta = null, syncToIDB = true) {
  serverQueryCache.delete(queryKey);
  serverQueryCacheComplete.delete(queryKey);
  serverQueryCacheMeta.delete(queryKey);
  serverQueryCache.set(queryKey, jobs);
  if (complete) serverQueryCacheComplete.add(queryKey);
  const normalizedMeta = (meta && typeof meta === 'object') ? { ...meta } : {
    nextOffset: Array.isArray(jobs) ? jobs.length : 0,
    hasMore: !complete,
    total: Array.isArray(jobs) ? jobs.length : 0
  };
  serverQueryCacheMeta.set(queryKey, normalizedMeta);

  if (syncToIDB) {
    persistQueryToIDB(queryKey, jobs, complete, normalizedMeta);
  }

  let totalRows = 0;
  for (const rawList of serverQueryCache.values()) {
    totalRows += Array.isArray(rawList) ? rawList.length : 0;
  }

  while (serverQueryCache.size > 1 && (serverQueryCache.size > MAX_QUERY_CACHE_ENTRIES || totalRows > MAX_QUERY_CACHE_ROWS)) {
    const oldestKey = serverQueryCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestList = serverQueryCache.get(oldestKey);
    totalRows -= Array.isArray(oldestList) ? oldestList.length : 0;
    serverQueryCache.delete(oldestKey);
    serverQueryCacheComplete.delete(oldestKey);
    serverQueryCacheMeta.delete(oldestKey);
  }
}

function renderFeedSkeletonHtml(statusKey) {
  const labelMap = {
    new: 'Inbox',
    saved: 'Saved',
    applied: 'Pipeline',
    ignored: 'Archived',
    va: 'Remote VA'
  };
  const label = labelMap[statusKey] || 'opportunities';
  const skeletonCard = `
    <div class="job-card-skeleton" aria-hidden="true">
      <div class="skeleton-main">
        <div class="skeleton-line skeleton-title"></div>
        <div class="skeleton-line skeleton-meta"></div>
      </div>
      <div class="skeleton-actions">
        <div class="skeleton-pill"></div>
        <div class="skeleton-circle"></div>
      </div>
    </div>
  `;
  return `
    <div class="feed-skeleton-status" role="status" aria-live="polite">
      <span class="sentinel-spinner" aria-hidden="true"></span>
      <span>Loading ${label} opportunities...</span>
    </div>
    ${skeletonCard.repeat(4)}
  `;
}

function syncJobMutationInQueryCache(jobId, updates, fallbackJob) {
  if (!updates || typeof updates !== 'object') return;
  for (const [key, rawList] of serverQueryCache.entries()) {
    if (!Array.isArray(rawList)) continue;
    const idx = rawList.findIndex(j => j.id === jobId);
    if (idx !== -1) {
      rawList[idx] = { ...rawList[idx], ...updates };
      persistQueryToIDB(key, rawList, serverQueryCacheComplete.has(key), serverQueryCacheMeta.get(key));
    } else if (updates.status && key.includes(`status=${updates.status}&`) && fallbackJob) {
      rawList.unshift({ ...fallbackJob, ...updates });
      persistQueryToIDB(key, rawList, serverQueryCacheComplete.has(key), serverQueryCacheMeta.get(key));
    }
  }
}

function findSupersetPreviewJobs(token, targetStatus, { isVA, isSavedView, isAppliedView }) {
  const prefix = `${token || ''}::`;
  const statusNeedle = `status=${encodeURIComponent(isVA ? 'all' : targetStatus)}`;
  for (const [key, rawList] of serverQueryCache.entries()) {
    if (!key.startsWith(prefix) || !key.includes(statusNeedle)) continue;
    const qs = key.slice(prefix.length);
    const kp = new URLSearchParams(qs);
    if ((kp.get('role') || 'All') !== 'All') continue;
    if ((kp.get('experience_level') || 'All') !== 'All') continue;
    if ((kp.get('platform') || 'All') !== 'All') continue;
    if (kp.get('search')) continue;
    if (kp.get('has_salary') === '1' && !hasSalaryOnly) continue;
    if (kp.get('remote_only') === '1' && !remoteOnly && !isVA) continue;
    if (kp.get('hide_senior') === '1' && !hideSenior) continue;
    const cachedDate = kp.get('date_filter') || 'all';
    if (cachedDate !== currentDateFilter && cachedDate !== 'all') continue;

    let preview = buildFilteredJobsFromRaw(rawList, { isVA, isSavedView, isAppliedView });
    if (currentRole && currentRole !== 'All' && !isVA) {
      const targetFamily = typeof roleFamily === 'function' ? roleFamily(currentRole) : currentRole;
      preview = preview.filter(j => {
        const cat = typeof inferJobCategoryForChip === 'function' ? inferJobCategoryForChip(j) : (j.role_category || '');
        return cat === currentRole || cat === targetFamily || (j.role_category || '') === currentRole;
      });
    }
    if (currentLevel && currentLevel !== 'All' && !isVA) {
      const levels = new Set(currentLevel.split(',').map(s => s.trim()).filter(Boolean));
      preview = preview.filter(j => levels.has(j.experience_level || 'Unspecified'));
    }
    if (currentPlatform && currentPlatform !== 'All') {
      const pLower = currentPlatform.toLowerCase();
      preview = preview.filter(j => (j.platform || '').toLowerCase() === pLower || (Array.isArray(j.sources) && j.sources.some(s => (s.platform || '').toLowerCase() === pLower)));
    }
    if (hasSalaryOnly) {
      preview = preview.filter(j => j.salary && j.salary.toLowerCase() !== 'nan' && j.salary !== 'None');
    }
    if (remoteOnly && !isVA) {
      preview = preview.filter(j => /remote|wfh|worldwide/i.test(j.location || ''));
    }
    if (searchQuery && searchQuery.trim()) {
      const words = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
      preview = preview.filter(j => {
        const hay = `${j.title || ''} ${j.company || ''} ${j.location || ''} ${j.role_category || ''} ${j.notes || ''}`.toLowerCase();
        return words.every(w => hay.includes(w));
      });
    }
    if (preview.length === 0 && !serverQueryCacheComplete.has(key)) {
      continue;
    }
    return preview;
  }
  return null;
}

function prefetchSiblingStatusTabs(token) {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
  if (typeof resilientFetchWithRetry !== 'function') return;
  clearTimeout(tabPrefetchTimer);
  tabPrefetchTimer = setTimeout(async () => {
    if (token !== currentSessionToken) return;
    const siblingStatuses = ['new', 'saved', 'applied'].filter(st => st !== currentStatus);
    for (const st of siblingStatuses) {
      if (token !== currentSessionToken) return;
      const f = (typeof viewFilters !== 'undefined' && viewFilters[st]) ? viewFilters[st] : {};
      const dateVal = f.date || (['saved', 'applied'].includes(st) ? 'all' : '7days');
      const roleVal = f.role || 'All';
      const levelVal = f.level || 'All';
      const platformVal = f.platform || 'All';
      const searchVal = f.search || '';
      const p = new URLSearchParams({
        status: st,
        role: roleVal,
        experience_level: levelVal,
        search: searchVal,
        date_filter: dateVal
      });
      if (f.salary) p.set('has_salary', '1');
      if (f.remote) p.set('remote_only', '1');
      if (f.senior) p.set('hide_senior', '1');
      if (roleVal === 'All' || (typeof roleFamily === 'function' && roleFamily(roleVal) === 'Virtual Assistant')) {
        p.set('include_va', '1');
      }
      if (platformVal && platformVal !== 'All') p.set('platform', platformVal);

      const qKey = `${token || ''}::${p.toString()}`;
      if (serverQueryCache.has(qKey) || inflightPrefetchKeys.has(qKey)) continue;
      inflightPrefetchKeys.add(qKey);
      try {
        p.set('limit', String(FEED_BATCH_SIZE));
        p.set('offset', '0');
        const res = await resilientFetchWithRetry(`/api/jobs?${p.toString()}`, {}, 2);
        if (!res.ok || token !== currentSessionToken) continue;
        const data = await res.json();
        if (token === currentSessionToken && Array.isArray(data.jobs)) {
          cacheServerQuery(qKey, data.jobs, !data.has_more, {
            nextOffset: data.jobs.length,
            hasMore: Boolean(data.has_more) && data.jobs.length > 0,
            total: typeof data.total === 'number' ? data.total : data.jobs.length
          });
        }
      } catch (_) {
        // Silent background prefetch failure is harmless
      } finally {
        inflightPrefetchKeys.delete(qKey);
      }
    }
  }, 120);
}

function buildFilteredJobsFromRaw(rawServerJobs, { isVA, isSavedView, isAppliedView }) {
  let jobs = (rawServerJobs || []).map(j => ({ ...j }));

  // Local-First Overrides Overlay
  const overrides = getLocalStatusOverrides();
  jobs.forEach(j => {
    const ov = overrides[String(j.id)];
    if (ov) {
      if (ov.status !== undefined && ov.status !== null) j.status = ov.status;
      if (ov.notes !== undefined && ov.notes !== null) j.notes = ov.notes;
      if (ov.stage !== undefined && ov.stage !== null) j.pipeline_stage = ov.stage;
      if (ov.follow_up_date !== undefined && ov.follow_up_date !== null) j.follow_up_date = ov.follow_up_date;
      if (ov.application_handling !== undefined) j.application_handling = ov.application_handling;
      if (ov.applied_at) j.applied_at = ov.applied_at;
    }
  });

  // Filter out jobs whose overridden status doesn't match currentStatus
  if (!isVA && currentStatus !== 'all') {
    jobs = jobs.filter(j => (j.status || 'new') === currentStatus);
  } else if (isVA) {
    if (currentStatus === 'ignored') {
      jobs = jobs.filter(j => j.status === 'ignored');
    } else {
      jobs = jobs.filter(j => j.status !== 'ignored');
    }
  }

  if (isAppliedView && currentPipelineStage && currentPipelineStage !== 'All') {
    const targetStage = currentPipelineStage.toLowerCase();
    jobs = jobs.filter(j => {
      const stage = (j.pipeline_stage || '').toLowerCase();
      const notes = (j.notes || '').toLowerCase();
      const handling = (j.application_handling || '').toLowerCase();
      if (targetStage === 'screening' || targetStage === 'hr_screening') {
        return stage === 'hr_screening' || stage === 'screening' || notes.includes('screening');
      }
      if (targetStage === 'tech_exam' || targetStage === 'tech' || targetStage === 'technical') {
        return stage === 'tech_exam' || stage === 'tech' || notes.includes('assessment') || notes.includes('exam');
      }
      if (targetStage === 'final_interview' || targetStage === 'final' || targetStage === 'interview') {
        return stage === 'final_interview' || stage === 'final' || stage === 'interview' || notes.includes('interview');
      }
      if (targetStage === 'offer') {
        return stage === 'offer' || notes.includes('offer');
      }
      if (targetStage === 'rejected') {
        return stage === 'rejected' || notes.includes('reject');
      }
      if (targetStage === 'needs_human' || targetStage === 'action_required') {
        return handling === 'needs_human' || notes.includes('action required') || notes.includes('action items');
      }
      if (targetStage === 'applied') {
        return stage === 'applied' || !stage;
      }
      return stage === targetStage;
    });
  }

  // Inject any locally saved/applied jobs that the server might not have yet (e.g. serverless cold start / lag)
  if ((currentStatus === 'applied' || currentStatus === 'saved') && !isVA &&
      currentRole === 'All' && currentPlatform === 'All' && !searchQuery &&
      currentLevel === 'All' && ['all', 'anytime'].includes(currentDateFilter) &&
      !hasSalaryOnly && !remoteOnly) {
    const existingIds = new Set(jobs.map(j => j.id));
    for (const [idStr, ov] of Object.entries(overrides)) {
      const idNum = parseInt(idStr, 10);
      if (!existingIds.has(idNum) && ov.status === currentStatus && ov.job) {
        const injectedJob = { ...ov.job };
        injectedJob.status = ov.status;
        if (ov.notes) injectedJob.notes = ov.notes;
        if (ov.application_handling !== undefined) injectedJob.application_handling = ov.application_handling;
        if (ov.stage) injectedJob.pipeline_stage = ov.stage;
        if (ov.follow_up_date) injectedJob.follow_up_date = ov.follow_up_date;
        if (ov.applied_at) injectedJob.applied_at = ov.applied_at;
        jobs.unshift(injectedJob);
      }
    }
  }

  // Client-side Senior suppression
  if (hideSenior && !selectedLevels.has('Senior / Lead')) {
    const seniorRegex = /\b(senior|sr\.?|lead|principal|staff|architect|director|manager)\b/i;
    jobs = jobs.filter(j => j.experience_level !== 'Senior / Lead' && !seniorRegex.test(j.title));
  }

  // Client-side Filter by Selected Skills
  if (filterBySkillsOnly && userStack.trim()) {
    jobs = jobs.filter(j => j.role_category === 'Video Editor' || getSkillsMatch(j).count > 0);
  }

  const applicationFilter = document.getElementById('application-filter')?.value || 'all';
  if (applicationFilter !== 'all') {
    jobs = filterByApplicationHandling(jobs, applicationFilter);
  }
  if (isSavedView) jobs = filterByTag(jobs, document.getElementById('tag-filter')?.value || 'all');
  return jobs;
}

async function loadJobs(options = {}) {
  if (bulacanMode && bulacanSubView === 'companies' && currentStatus !== 'gmail' && typeof loadBulacanCompaniesIntoFeed === 'function') {
    return await loadBulacanCompaniesIntoFeed();
  }
  const bypassCache = Boolean(options && options.bypassCache);
  const sequence = ++loadJobsSequence;
  if (activeJobsController) activeJobsController.abort();
  const requestController = new AbortController();
  activeJobsController = requestController;
  const token = currentSessionToken;
  const feed = document.getElementById('job-feed');
  const loadingIndicator = document.getElementById('feed-loading-indicator');
  clearTimeout(loadingIndicatorTimer);
  let renderedFromPreview = false;

  const handlingFilterRow = document.getElementById('application-filter-row');
  if (handlingFilterRow) handlingFilterRow.style.display = 'flex';
  const pipelineHeader = document.getElementById('pipeline-hub-header');
  const stageFilterRow = document.getElementById('pipeline-stage-filter-row');
  const feedSummary = document.querySelector('.feed-summary-bar');
  if (feedSummary) feedSummary.style.display = currentStatus === 'gmail' ? 'none' : '';
  const activeView = typeof currentViewMode !== 'undefined' ? currentViewMode : 'tech';
  const isSavedView = activeView === 'tech' && currentStatus === 'saved';
  const tagFilterRow = document.getElementById('tag-filter-row');
  if (tagFilterRow) tagFilterRow.style.display = isSavedView ? '' : 'none';
  const isAppliedView = activeView === 'tech' && currentStatus === 'applied';
  if (pipelineHeader) {
    pipelineHeader.style.display = isAppliedView ? 'block' : 'none';
  }
  if (stageFilterRow) {
    stageFilterRow.style.display = isAppliedView ? 'flex' : 'none';
  }

  try {
    const isVA = activeView === 'va';
    const params = new URLSearchParams({
      status: isVA ? 'all' : currentStatus,
      role: isVA ? 'Virtual Assistant' : currentRole,
      experience_level: isVA ? 'All' : currentLevel,
      search: searchQuery,
      date_filter: currentDateFilter
    });
    if (hasSalaryOnly) params.set('has_salary', '1');
    if (isVA || remoteOnly) params.set('remote_only', '1');
    if (!isVA && bulacanMode) {
      params.set('bulacan_mode', '1');
      if (bulacanIncludeQC) params.set('bulacan_include_qc', '1');
    }
    if (!isVA && hideSenior) params.set('hide_senior', '1');
    if (isVA || currentRole === 'All' || roleFamily(currentRole) === 'Virtual Assistant') {
      params.set('include_va', '1');
    }
    if (currentPlatform && currentPlatform !== 'All') {
      params.set('platform', currentPlatform);
    }
    if (isAppliedView && currentPipelineStage && currentPipelineStage !== 'All') {
      params.set('pipeline_stage', currentPipelineStage);
    }
    if (isSavedView) {
      const tagFilterVal = document.getElementById('tag-filter')?.value || 'all';
      if (tagFilterVal && tagFilterVal !== 'all') params.set('tag_filter', tagFilterVal);
    }
    const appFilterVal = document.getElementById('application-filter')?.value || 'all';
    if (appFilterVal && appFilterVal !== 'all') params.set('application_handling', appFilterVal);

    const baseParamsString = params.toString();
    const queryKey = `${token || ''}::${baseParamsString}`;
    feedQueryParamsString = baseParamsString;
    feedQueryKey = queryKey;
    feedLoadingMore = false;
    let hasCached = !bypassCache && serverQueryCache.has(queryKey);
    let cachedIsComplete = !bypassCache && serverQueryCacheComplete.has(queryKey);

    if (!bypassCache && !hasCached && typeof window !== 'undefined' && window.indexedDB) {
      const idbData = await getCachedQueryFromIDB(queryKey);
      if (sequence !== loadJobsSequence || token !== currentSessionToken) return;
      if (idbData && Array.isArray(idbData.jobs) && idbData.jobs.length > 0) {
        cacheServerQuery(queryKey, idbData.jobs, idbData.complete, idbData.meta, false);
        hasCached = true;
        cachedIsComplete = Boolean(idbData.complete);
      }
    }

    if (hasCached) {
      const cachedRaw = serverQueryCache.get(queryKey);
      const cachedMeta = serverQueryCacheMeta.get(queryKey);
      serverQueryCache.delete(queryKey);
      serverQueryCache.set(queryKey, cachedRaw);
      feedRawJobs = Array.isArray(cachedRaw) ? cachedRaw.slice() : [];
      feedNextOffset = cachedMeta ? cachedMeta.nextOffset : feedRawJobs.length;
      feedHasMore = cachedMeta ? Boolean(cachedMeta.hasMore) : !cachedIsComplete;
      feedTotalMatches = cachedMeta && typeof cachedMeta.total === 'number' ? cachedMeta.total : feedRawJobs.length;
      const cachedFiltered = buildFilteredJobsFromRaw(feedRawJobs, { isVA, isSavedView, isAppliedView });
      jobsList = cachedFiltered;
      selectedIndex = 0;
      if (typeof selectedJobIds !== 'undefined') {
        const visibleIds = new Set(cachedFiltered.map(j => j.id));
        selectedJobIds = new Set([...selectedJobIds].filter(id => visibleIds.has(id)));
      }
      renderJobs();
      if (typeof updateCategoryChipCounts === 'function') updateCategoryChipCounts(cachedFiltered);
      updateSummaryText(feedHasMore ? Math.max(feedTotalMatches, cachedFiltered.length) : cachedFiltered.length);
      if (feed?.classList) feed.classList.remove('is-filtering');
      if (feed?.setAttribute) feed.setAttribute('aria-busy', 'true');
      loadingIndicatorTimer = setTimeout(() => {
        if (sequence === loadJobsSequence && token === currentSessionToken && loadingIndicator) {
          loadingIndicator.hidden = false;
        }
      }, 180);
      renderedFromPreview = true;
    } else {
      const supersetPreview = bypassCache ? null : findSupersetPreviewJobs(token, currentStatus, { isVA, isSavedView, isAppliedView });
      if (supersetPreview !== null) {
        jobsList = supersetPreview;
        selectedIndex = 0;
        renderJobs();
        if (typeof updateCategoryChipCounts === 'function') updateCategoryChipCounts(supersetPreview);
        updateSummaryText(supersetPreview.length);
        if (feed?.setAttribute) feed.setAttribute('aria-busy', 'true');
        loadingIndicatorTimer = setTimeout(() => {
          if (sequence === loadJobsSequence && token === currentSessionToken && loadingIndicator) {
            loadingIndicator.hidden = false;
          }
        }, 180);
        renderedFromPreview = true;
      } else {
        if (feed?.setAttribute) feed.setAttribute('aria-busy', 'true');
        if (loadingIndicator) loadingIndicator.hidden = false;
        feed.innerHTML = renderFeedSkeletonHtml(isVA ? 'va' : currentStatus);
      }
    }

    params.set('limit', String(FEED_BATCH_SIZE));
    params.set('offset', '0');
    const res = await resilientFetchWithRetry(`/api/jobs?${params.toString()}`, { signal: requestController.signal }, 3);
    if (sequence !== loadJobsSequence || token !== currentSessionToken) return;
    if (!res.ok) throw new Error(`Unable to load jobs (${res.status})`);
    const data = await res.json();
    if (sequence !== loadJobsSequence || token !== currentSessionToken) return;

    const page = Array.isArray(data.jobs) ? data.jobs : [];
    const pageHasMore = Boolean(data.has_more) && page.length > 0;
    const serverTotal = typeof data.total === 'number' ? data.total : page.length;
    feedRawJobs = page.slice();
    feedNextOffset = page.length;
    feedHasMore = pageHasMore;
    feedTotalMatches = serverTotal;

    cacheServerQuery(queryKey, feedRawJobs, !pageHasMore, {
      nextOffset: feedNextOffset,
      hasMore: feedHasMore,
      total: feedTotalMatches
    });

    const jobs = buildFilteredJobsFromRaw(feedRawJobs, { isVA, isSavedView, isAppliedView });
    jobsList = jobs;
    selectedIndex = 0;
    if (typeof selectedJobIds !== 'undefined') {
      const visibleIds = new Set(jobs.map(j => j.id));
      selectedJobIds = new Set([...selectedJobIds].filter(id => visibleIds.has(id)));
    }
    const existingStaleBanner = document.getElementById('stale-cache-banner');
    if (existingStaleBanner?.remove) existingStaleBanner.remove();
    renderJobs();
    if (typeof updateCategoryChipCounts === 'function') updateCategoryChipCounts(jobs);
    updateSummaryText(pageHasMore ? Math.max(feedTotalMatches, jobs.length) : jobs.length);
    if (filterBySkillsOnly && userStack.trim() && jobs.length === 0 && feedHasMore) {
      fetchNextJobsPage(FEED_BATCH_SIZE);
    }
    prefetchSiblingStatusTabs(token);
  } catch (err) {
    if (sequence !== loadJobsSequence || token !== currentSessionToken) return;
    if (err?.name === 'AbortError' && requestController.signal.aborted) return;
    if (renderedFromPreview) {
      console.warn('Background revalidation failed; keeping cached opportunities visible:', err);
      const staleHtml = `
        <div id="stale-cache-banner" class="va-view-header stale-cache-banner" role="status" aria-live="polite" style="border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.08);">
          <span class="va-view-text">Showing locally cached results — couldn't refresh latest data from server.</span>
          <button type="button" class="btn-return-tech" onclick="loadJobs({ bypassCache: true })">Retry</button>
        </div>`;
      if (feed) {
        const existing = document.getElementById('stale-cache-banner');
        if (existing?.remove) existing.remove();
        if (typeof feed.insertAdjacentHTML === 'function') {
          feed.insertAdjacentHTML('afterbegin', staleHtml);
        } else {
          feed.innerHTML = staleHtml + (feed.innerHTML || '');
        }
      }
      return;
    }
    const hostHint = (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(location.hostname || ''))
      ? 'Check server connectivity on localhost:8000'
      : 'The server took too long to respond. Click Refresh or switch filters to retry.';
    feed.innerHTML = `
      <div class="state-empty">
        <p>Error retrieving opportunities: ${escapeHtml(err.message)}</p>
        <span class="sub-text">${hostHint}</span>
      </div>`;
  } finally {
    if (activeJobsController === requestController) activeJobsController = null;
    clearTimeout(loadingIndicatorTimer);
    if (sequence === loadJobsSequence && token === currentSessionToken) {
      if (feed?.classList) feed.classList.remove('is-filtering');
      if (feed?.setAttribute) feed.setAttribute('aria-busy', 'false');
      if (loadingIndicator) setTimeout(() => {
        if (sequence === loadJobsSequence) loadingIndicator.hidden = true;
      }, 150);
    }
  }
}

async function fetchNextJobsPage(targetCount) {
  if (!feedHasMore || feedLoadingMore || !feedQueryParamsString) return false;
  const sequence = loadJobsSequence;
  const token = currentSessionToken;
  const requestController = activeJobsController;
  const queryKey = feedQueryKey;
  const activeView = typeof currentViewMode !== 'undefined' ? currentViewMode : 'tech';
  const isVA = activeView === 'va';
  const isSavedView = activeView === 'tech' && currentStatus === 'saved';
  const isAppliedView = activeView === 'tech' && currentStatus === 'applied';

  feedLoadingMore = true;
  try {
    const desiredCount = Math.max(targetCount || (jobsList.length + FEED_BATCH_SIZE), jobsList.length + 1);
    let pagesFetched = 0;
    while (feedHasMore && jobsList.length < desiredCount && pagesFetched < 5) {
      if (sequence !== loadJobsSequence || token !== currentSessionToken) return false;
      const pageParams = new URLSearchParams(feedQueryParamsString);
      pageParams.set('limit', String(FEED_BATCH_SIZE));
      pageParams.set('offset', String(feedNextOffset));
      pageParams.set('include_total', '0');
      const fetchOpts = requestController ? { signal: requestController.signal } : {};
      const res = await resilientFetchWithRetry(`/api/jobs?${pageParams.toString()}`, fetchOpts, 3);
      if (sequence !== loadJobsSequence || token !== currentSessionToken) return false;
      if (!res.ok) break;
      const data = await res.json();
      if (sequence !== loadJobsSequence || token !== currentSessionToken) return false;
      const page = Array.isArray(data.jobs) ? data.jobs : [];
      pagesFetched++;
      if (page.length === 0) {
        feedHasMore = false;
        break;
      }
      const seenIds = new Set(feedRawJobs.map(j => j.id));
      for (const item of page) {
        if (!seenIds.has(item.id)) {
          feedRawJobs.push(item);
          seenIds.add(item.id);
        }
      }
      feedNextOffset += page.length;
      feedHasMore = Boolean(data.has_more) && page.length > 0;
      if (typeof data.total === 'number' && data.total > feedTotalMatches) {
        feedTotalMatches = data.total;
      }
      jobsList = buildFilteredJobsFromRaw(feedRawJobs, { isVA, isSavedView, isAppliedView });
    }
    if (sequence !== loadJobsSequence || token !== currentSessionToken) return false;
    if (!feedHasMore) feedTotalMatches = jobsList.length;
    cacheServerQuery(queryKey, feedRawJobs, !feedHasMore, {
      nextOffset: feedNextOffset,
      hasMore: feedHasMore,
      total: feedTotalMatches
    });
    if (typeof appendRenderedJobsToDom === 'function') {
      appendRenderedJobsToDom(targetCount);
    }
    if (typeof updateCategoryChipCounts === 'function') updateCategoryChipCounts(jobsList);
    updateSummaryText(feedHasMore ? Math.max(feedTotalMatches, jobsList.length) : jobsList.length);
    return true;
  } catch (err) {
    if (err?.name === 'AbortError') return false;
    return false;
  } finally {
    if (sequence === loadJobsSequence) feedLoadingMore = false;
  }
}

// Skills matching calculator
function getSkillsMatch(job) {
  if (!userStack || !userStack.trim()) return { count: 0, matched: [] };
  if (!job || typeof job !== 'object') return { count: 0, matched: [] };

  const memoKey = `${userStack}\0${job.title || ''}\0${job.experience_level || ''}\0${job.notes || ''}`;
  if (job._skillsMemoKey === memoKey && job._skillsMemoResult) {
    return job._skillsMemoResult;
  }

  let compiled = getSkillsMatch._compiledStack;
  if (!compiled || compiled.rawStack !== userStack) {
    const rawTokens = userStack.split(',').map(s => s.trim()).filter(Boolean);
    const compiledTokens = rawTokens.map(token => {
      const subParts = (token.includes('/') ? token.split('/').map(p => p.trim()) : [token])
        .filter(Boolean)
        .map(part => {
          const cleanPart = part.toLowerCase();
          const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return {
            cleanPart,
            regex: new RegExp(`(^|\\W)${escaped}(\\W|$)`, 'i')
          };
        });
      return { token, subParts };
    });
    compiled = { rawStack: userStack, tokens: compiledTokens };
    getSkillsMatch._compiledStack = compiled;
  }

  const targetKey = `${job.title || ''}\0${job.notes || ''}`;
  let targetText = job._lowerSearchTarget;
  if (job._lowerSearchTargetKey !== targetKey || typeof targetText !== 'string') {
    targetText = `${job.title || ''} ${job.description || ''} ${job.company || ''} ${job.location || ''} ${job.role_category || ''} ${job.experience_level || ''} ${job.notes || ''}`.toLowerCase();
    job._lowerSearchTargetKey = targetKey;
    job._lowerSearchTarget = targetText;
  }

  const matched = [];
  for (const { token, subParts } of compiled.tokens) {
    let isMatch = false;

    for (const { cleanPart, regex } of subParts) {
      if (cleanPart === 'junior' || cleanPart === 'entry' || cleanPart === 'junior / entry') {
        isMatch = job.experience_level === 'Junior / Entry';
        if (!job.experience_level || job.experience_level === 'Unspecified') {
          isMatch = /\b(junior|jr\.?|entry[- ]level|associate|intern(?:ship)?|trainee|fresh grad|early career|ojt)\b/i.test(job.title || '');
        }
        if (isMatch) break;
        continue;
      }
      if (cleanPart === 'full stack' && (targetText.includes('fullstack') || targetText.includes('full stack'))) {
        isMatch = true;
        break;
      }
      if (cleanPart === 'node.js' && (targetText.includes('node.js') || targetText.includes('nodejs') || targetText.includes('node '))) {
        isMatch = true;
        break;
      }
      if ((cleanPart === 'c#' || cleanPart === '.net' || cleanPart === 'c# / .net') &&
          (targetText.includes('c#') || targetText.includes('.net') || targetText.includes('dotnet') || targetText.includes('csharp'))) {
        isMatch = true;
        break;
      }
      if (cleanPart === 'c++' && (targetText.includes('c++') || targetText.includes('cpp'))) {
        isMatch = true;
        break;
      }
      if ((cleanPart === 'kmp' || cleanPart === 'kmm' || cleanPart === 'compose multiplatform' || cleanPart === 'kotlin multiplatform') &&
          (targetText.includes('kmp') || targetText.includes('kmm') || targetText.includes('compose multiplatform') || targetText.includes('kotlin multiplatform'))) {
        isMatch = true;
        break;
      }
      if ((cleanPart === 'android media3' || cleanPart === 'media3' || cleanPart === 'exoplayer') &&
          (targetText.includes('media3') || targetText.includes('exoplayer'))) {
        isMatch = true;
        break;
      }
      if ((cleanPart === 'ci/cd' || cleanPart === 'cicd') &&
          (targetText.includes('ci/cd') || targetText.includes('cicd') || targetText.includes('continuous integration'))) {
        isMatch = true;
        break;
      }
      if ((cleanPart === 'qa' || cleanPart === 'sdet' || cleanPart === 'qa automation') &&
          (targetText.includes('qa') || targetText.includes('sdet') || targetText.includes('quality assurance') || targetText.includes('testing'))) {
        isMatch = true;
        break;
      }
      if (regex.test(targetText)) {
        isMatch = true;
        break;
      }
    }

    if (isMatch) {
      matched.push(token);
    }
  }
  const result = { count: matched.length, matched };
  job._skillsMemoKey = memoKey;
  job._skillsMemoResult = result;
  return result;
}

// Chip & Stack helpers
function getActiveSkills() {
  if (!userStack || !userStack.trim()) return [];
  return userStack.split(',').map(s => s.trim()).filter(Boolean);
}

function renderSkillMatrix() {
  renderActiveStackStrip();
  const activeContainer = document.getElementById('active-tags-container');
  const categoriesContainer = document.getElementById('preset-categories-container');
  const activeList = getActiveSkills();
  const activeSet = new Set(activeList.map(s => s.toLowerCase()));

  // 1. Render active tags flex with 1-click remove
  if (activeContainer) {
    if (activeList.length === 0) {
      activeContainer.innerHTML = `<span class="empty-tags-hint">No active keywords. Type a custom skill above or click quick-add presets below.</span>`;
    } else {
      activeContainer.innerHTML = activeList.map(skill => `
        <span class="active-tag-pill">
          <span>${escapeHtml(skill)}</span>
          <button type="button" class="btn-remove-tag" data-skill="${escapeHtml(skill)}" onclick="removeSkill(this.dataset.skill)" title="Remove ${escapeHtml(skill)}" aria-label="Remove ${escapeHtml(skill)}">&times;</button>
        </span>
      `).join('');
    }
  }

  // 2. Render categorized presets grid
  if (categoriesContainer) {
    categoriesContainer.innerHTML = PRESET_CATEGORIES.map(cat => `
      <div class="preset-category-block">
        <span class="preset-category-title">${escapeHtml(cat.category)}</span>
        <div class="preset-chips-flex">
          ${cat.skills.map(skill => {
            const isActive = activeSet.has(skill.toLowerCase());
            return `
              <button type="button"
                      class="preset-chip ${isActive ? 'active' : ''}"
                      onclick="toggleSkill('${escapeHtml(skill)}')"
                      title="${isActive ? 'Remove ' + skill : 'Add ' + skill}">
                <span>${escapeHtml(skill)}</span>
                <span class="chip-symbol">${isActive ? '✓' : '+'}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `).join('');
  }

  updateFilterButtonState();
  updateActiveSkillsBadge();
}

let isMatrixCollapsed = localStorage.getItem('job_accel_matrix_collapsed') !== '0';

function toggleActiveMatrixCollapse() {
  isMatrixCollapsed = !isMatrixCollapsed;
  localStorage.setItem('job_accel_matrix_collapsed', isMatrixCollapsed ? '1' : '0');
  updateMatrixCollapsedState();
}

function updateMatrixCollapsedState() {
  const strip = document.getElementById('active-stack-strip');
  const label = document.getElementById('strip-collapse-label');
  const activeList = getActiveSkills();

  if (strip) {
    strip.classList.toggle('is-collapsed', isMatrixCollapsed);
  }
  if (label) {
    label.textContent = isMatrixCollapsed ? `Show Chips (${activeList.length})` : 'Collapse';
  }
}

// Render dashboard active stack strip (with collapsible support)
function renderActiveStackStrip() {
  const chipsContainer = document.getElementById('strip-active-chips');
  const countBadge = document.getElementById('strip-active-count');
  const previewContainer = document.getElementById('strip-preview-inline');
  const activeList = getActiveSkills();

  if (countBadge) {
    countBadge.textContent = `${activeList.length} Active`;
  }

  if (previewContainer) {
    if (activeList.length === 0) {
      previewContainer.innerHTML = `<span class="strip-preview-empty" style="color: var(--text-tertiary); font-size: 0.72rem;">(No active skills)</span>`;
    } else {
      const topFew = activeList.slice(0, 4);
      const remaining = activeList.length - topFew.length;
      previewContainer.innerHTML = topFew.map(s => `<span class="strip-preview-pill">${escapeHtml(s)}</span>`).join('') +
        (remaining > 0 ? `<span class="strip-preview-more">+${remaining} more</span>` : '');
    }
  }

  updateMatrixCollapsedState();

  if (!chipsContainer) return;

  if (activeList.length === 0) {
    chipsContainer.innerHTML = `
      <div class="strip-empty-prompt">
        <span>No keywords active in stack matrix. Opportunities cannot be scored.</span>
        <button type="button" class="btn-strip-action" onclick="resetToCandidateProfile()">Load Candidate Stack</button>
      </div>
    `;
    return;
  }

  chipsContainer.innerHTML = activeList.map(skill => `
    <span class="strip-tag-pill">
      <span>${escapeHtml(skill)}</span>
      <button type="button" class="btn-strip-remove-tag" data-skill="${escapeHtml(skill)}" onclick="removeSkill(this.dataset.skill)" title="Remove ${escapeHtml(skill)}" aria-label="Remove ${escapeHtml(skill)}">&times;</button>
    </span>
  `).join('');
}

// Backward-compatible alias
function renderSkillChips() {
  renderSkillMatrix();
}

function addManualKeyword() {
  const input = document.getElementById('manual-keyword-input');
  if (!input) return;
  const raw = input.value.trim();
  if (!raw) return;

  const tokens = raw.split(',').map(s => s.trim()).filter(Boolean);
  let activeList = getActiveSkills();
  let addedCount = 0;

  for (const token of tokens) {
    if (!activeList.some(s => s.toLowerCase() === token.toLowerCase())) {
      activeList.push(token);
      addedCount++;
    }
  }

  if (addedCount > 0) {
    saveActiveSkills(activeList);
    showToast(`Added ${addedCount === 1 ? `"${tokens[0]}"` : `${addedCount} keywords`} to target stack.`);
  } else {
    showToast(`Keyword "${tokens[0]}" is already active in your stack.`);
  }

  input.value = '';
  input.focus();
}

function handleManualKeywordKeyDown(event) {
  if (event.key === 'Enter') {
    event.preventDefault();
    addManualKeyword();
  } else if (event.key === ',' && !event.shiftKey) {
    event.preventDefault();
    addManualKeyword();
  }
}

function removeSkill(skill) {
  let activeList = getActiveSkills();
  const lower = skill.toLowerCase();
  activeList = activeList.filter(s => s.toLowerCase() !== lower);
  saveActiveSkills(activeList);
  showToast(`Removed "${skill}".`);
}

function saveActiveSkills(activeList) {
  userStack = activeList.join(', ');
  const hiddenInput = document.getElementById('user-stack-input');
  if (hiddenInput) hiddenInput.value = userStack;
  persistSetting('target_stack', userStack);

  renderSkillMatrix();
  if (filterBySkillsOnly) {
    loadJobs();
  } else {
    renderJobs({ preserveWindow: true });
    updateSummaryText(jobsList.length);
  }
}

function toggleSkill(skill) {
  let activeList = getActiveSkills();
  const lower = skill.toLowerCase();
  const existingIdx = activeList.findIndex(s => s.toLowerCase() === lower);

  if (existingIdx >= 0) {
    activeList.splice(existingIdx, 1);
  } else {
    activeList.push(skill);
  }

  saveActiveSkills(activeList);
}

function resetToCandidateProfile() {
  const verifiedStack = [
    'Kotlin', 'Jetpack Compose', 'Android Media3', 'React', 'Next.js',
    'TypeScript', 'Node.js', 'Express', 'MySQL', 'Tailwind CSS', 'Junior / Entry'
  ];
  saveActiveSkills(verifiedStack);
  showToast('Reset to candidate verified stack profile (Louis Michael Ricafrente).');
}

function selectAllSkills() {
  const all = [...PRESET_SKILLS];
  saveActiveSkills(all);
  showToast('All preset skills selected.');
}

function clearAllSkills() {
  saveActiveSkills([]);
  showToast('All keywords cleared from stack matrix.');
}

function toggleFilterBySkills() {
  filterBySkillsOnly = !filterBySkillsOnly;
  persistSetting('filter_skills_only', filterBySkillsOnly ? '1' : '0');
  updateFilterButtonState();
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function toggleSkillsOnly(checkbox) {
  filterBySkillsOnly = checkbox.checked;
  persistSetting('filter_skills_only', filterBySkillsOnly ? '1' : '0');
  updateFilterButtonState();
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function updateFilterButtonState() {
  const btn = document.getElementById('filter-by-skills-btn');
  const cb = document.getElementById('skills-only-checkbox');
  if (cb) cb.checked = filterBySkillsOnly;
  if (btn) {
    if (filterBySkillsOnly) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  }
}

function toggleVaTraining() {
  vaTrainingEnabled = !vaTrainingEnabled;
  localStorage.setItem('job_accel_va_training_enabled', vaTrainingEnabled.toString());
  persistSetting('va_training_enabled', vaTrainingEnabled ? '1' : '0');
  syncFilterControlsUI();
  showToast(vaTrainingEnabled ? 'VA jobs will appear in the main inbox.' : 'VA jobs stay in the Remote VA tab.');
  loadJobs();
}

function toggleVaTrainingCheckbox(checkbox) {
  vaTrainingEnabled = checkbox.checked;
  localStorage.setItem('job_accel_va_training_enabled', vaTrainingEnabled.toString());
  persistSetting('va_training_enabled', vaTrainingEnabled ? '1' : '0');
  syncFilterControlsUI();
  showToast(vaTrainingEnabled ? 'VA jobs will appear in the main inbox.' : 'VA jobs stay in the Remote VA tab.');
  loadJobs();
}

function toggleAutoSync(checkbox) {
  autoSyncEnabled = checkbox.checked;
  localStorage.setItem('job_accel_auto_sync_enabled', String(autoSyncEnabled));
  persistSetting('auto_sync_enabled', autoSyncEnabled ? '1' : '0');
  showToast(autoSyncEnabled ? 'Automatic cloud sync enabled. It runs on the server schedule.' : 'Automatic job sync paused.');
}

// Calculate days since a given date string
function getDaysSince(dateStr) {
  if (!dateStr) return 0;
  try {
    const target = new Date(dateStr.slice(0, 10));
    const now = new Date();
    const diff = Math.max(0, Math.floor((now - target) / (1000 * 60 * 60 * 24)));
    return isNaN(diff) ? 0 : diff;
  } catch {
    return 0;
  }
}

// 1-Click Tailored Pitch Generator (Strictly Anti-Slop: No generic buzzwords, no em dashes)
function generateTailoredPitch(job) {
  if (job.role_category === 'Video Editor') {
    return `Hi ${job.company} Team,\n\nI am interested in the ${job.title} role. I use CapCut for simple short-form video edits. My editing portfolio is https://louisricafrente-studio.vercel.app/ . I would be happy to discuss your reference style, footage, workload and turnaround requirements.\n\nBest regards,\nLouis Michael Ricafrente`;
  }
  const match = getSkillsMatch(job);
  const techTokens = match.matched.filter(t => !/^(junior|senior|mid|entry|lead|intern|full stack|developer|engineer)$/i.test(t));
  const titleLower = (job.title || '').toLowerCase();

  let techSummary = 'modern full-stack web engineering and scalable backend architecture';
  if (techTokens.length > 0) {
    techSummary = techTokens.slice(0, 3).join(', ');
  } else if (titleLower.includes('android') || titleLower.includes('mobile') || titleLower.includes('kotlin') || job.role_category === 'Mobile') {
    techSummary = 'Kotlin Android development, Jetpack Compose, and modern mobile architecture';
  } else if (titleLower.includes('frontend') || titleLower.includes('react') || job.role_category === 'Frontend') {
    techSummary = 'React, TypeScript, Next.js, and responsive frontend systems';
  } else if (titleLower.includes('backend') || titleLower.includes('node') || job.role_category === 'Backend') {
    techSummary = 'Node.js, Express, REST APIs, and relational databases';
  } else if (job.role_category === 'Data/AI/ML' || titleLower.includes('data') || titleLower.includes('ai')) {
    techSummary = 'Python data processing, ML pipeline automation, and analytics';
  }

  return `Hi ${job.company} Team,\n\nI am reaching out regarding the ${job.title} role. With hands-on software development experience across ${techSummary}, I focus on writing reliable code and delivering clean user experiences. I would welcome an opportunity to discuss how my background aligns with your engineering goals.\n\nBest regards,\nLouis Michael Ricafrente`;
}

// Copy pitch to clipboard
function copyTailoredPitch(jobId, event) {
  if (event) event.stopPropagation();
  const job = jobsList.find(j => j.id === jobId);
  if (!job) return;

  const pitch = generateTailoredPitch(job);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(pitch).then(() => {
      showToast(`Tailored pitch copied for ${job.company}.`);
    }).catch(() => {
      fallbackCopy(pitch, job.company);
    });
  } else {
    fallbackCopy(pitch, job.company);
  }
}

function fallbackCopy(text, company) {
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
  showToast(`Tailored pitch copied for ${company}.`);
}

// Show toast notification with optional Undo / action button
function showToast(message, actionText = null, onAction = null) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast-item';

  const textSpan = document.createElement('span');
  textSpan.textContent = message;
  toast.appendChild(textSpan);

  if (actionText && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.className = 'toast-undo-btn';
    btn.type = 'button';
    btn.textContent = actionText;
    btn.onclick = (e) => {
      e.stopPropagation();
      toast.remove();
      onAction();
    };
    toast.appendChild(btn);
  }

  container.appendChild(toast);
  const duration = actionText ? 5000 : 2800;
  setTimeout(() => {
    toast.classList.add('fade-out');
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

// Render cards
let renderedJobsCount = 0;
let feedScrollObserver = null;
let feedScrollListenerAttached = false;
let feedScrollRafPending = false;

function hydrateJobDescription(detailsEl, idx) {
  if (!detailsEl || !detailsEl.open) return;
  const body = detailsEl.querySelector('.job-description-body[data-lazy-desc="1"]');
  if (!body) return;
  const job = jobsList[idx];
  body.textContent = (job && job.description) ? job.description : '';
  body.removeAttribute('data-lazy-desc');
}

function renderJobCardHtml(job, idx, overrides, isBulkOn, isAppliedView) {
  const isSelected = idx === selectedIndex ? 'selected' : '';
  const isBulkChecked = isBulkOn && typeof selectedJobIds !== 'undefined' && selectedJobIds.has(job.id);
  const ov = overrides[String(job.id)];

  // Level badge class
  let levelClass = 'badge-level-mid';
  const expLevel = job.experience_level || '';
  if (expLevel.includes('Junior') || expLevel.includes('Entry')) {
    levelClass = 'badge-level-junior';
  } else if (expLevel.includes('Senior') || expLevel.includes('Lead')) {
    levelClass = 'badge-level-senior';
  }

  const skillsMatch = getSkillsMatch(job);

  // Follow-up indicator logic
  const currentStage = job.pipeline_stage || 'applied';
  const appliedDays = getDaysSince(job.applied_at || job.date_posted || job.created_at);
  let followUpBadge = '';
  if (job.status === 'applied') {
    if (currentStage === 'applied' && appliedDays >= 5) {
      followUpBadge = `<span class="badge-followup-due" title="Applied ${appliedDays} days ago without status update">Follow-up due (${appliedDays}d)</span>`;
    } else if (currentStage === 'offer') {
      followUpBadge = `<span class="badge-offer-stage">Offer Received</span>`;
    } else if (currentStage !== 'rejected') {
      followUpBadge = `<span class="badge-date date-recent">${appliedDays}d in pipeline</span>`;
    }
  }

  const descStr = job.description || '';
  const isLazyDesc = descStr.length > 500;
  const descBodyHtml = isLazyDesc
    ? '<div class="job-description-body" data-lazy-desc="1"></div>'
    : `<div class="job-description-body">${escapeHtml(descStr)}</div>`;

  return `
    <div class="job-card ${isSelected}${isBulkChecked ? ' is-bulk-selected' : ''}" id="job-card-${idx}" onclick="selectCard(${idx})">
      ${isBulkOn ? `
        <label class="bulk-check-wrap" onclick="event.stopPropagation()" title="Select ${escapeHtml(job.title)}">
          <input type="checkbox" class="bulk-card-checkbox" ${isBulkChecked ? 'checked' : ''} onchange="toggleJobSelection(${job.id}, this.checked)" aria-label="Select ${escapeHtml(job.title)}">
        </label>
      ` : ''}
      <div class="job-main-block">
        <div class="job-headline">
          <a href="${escapeHtml(safeJobUrl(job.job_url))}" target="_blank" rel="noopener noreferrer"
             class="job-title-link" onclick="event.stopPropagation()">
            ${escapeHtml(job.title)}
          </a>
          <span class="company-identifier">@ ${escapeHtml(job.company)}</span>
          ${followUpBadge}
          ${applicationHandlingLabel(job) ? `<span class="badge-date ${job.application_handling === 'in_progress' ? 'badge-in-progress' : ''}" title="Application handling">${applicationHandlingLabel(job)}</span>` : ''}
          ${needsHumanTagBadge(job)}
        </div>

        <div class="job-meta-row">
          ${(() => {
            const rawSources = Array.isArray(job.sources) && job.sources.length > 0
              ? job.sources
              : [{ platform: job.platform, url: job.job_url }];
            const seenPlatforms = new Set();
            const sources = rawSources.filter(s => {
              const key = String(s.platform || job.platform || '').toLowerCase();
              if (seenPlatforms.has(key)) return false;
              seenPlatforms.add(key);
              return true;
            });

            if (sources.length > 1) {
              const visibleSources = sources.slice(0, 4);
              const extraCount = sources.length - visibleSources.length;
              return `
                <div class="multi-platform-group" title="Available on ${sources.length} job boards">
                  <span class="multi-platform-label">Available on:</span>
                  ${visibleSources.map(s => `
                    <a href="${escapeHtml(safeJobUrl(s.url))}" target="_blank" rel="noopener noreferrer"
                       class="badge-platform badge-source-link multi-source-badge"
                       onclick="event.stopPropagation()"
                       title="Open on ${escapeHtml(s.platform)}">
                      ${escapeHtml(s.platform)} ↗
                    </a>
                  `).join('')}
                  ${extraCount > 0 ? `<span class="multi-platform-label">+${extraCount} more</span>` : ''}
                </div>
              `;
            }
            const single = sources[0];
            return `
              <a href="${escapeHtml(safeJobUrl(single.url || job.job_url))}" target="_blank" rel="noopener noreferrer"
                 class="badge-platform badge-source-link"
                 onclick="event.stopPropagation()"
                 title="Open on ${escapeHtml(single.platform || job.platform)}">
                ${escapeHtml(single.platform || job.platform)} ↗
              </a>
            `;
          })()}
          <span class="badge-level ${levelClass}">${escapeHtml(expLevel)}</span>
          <span class="job-location-tag">${escapeHtml((!job.location || job.location.toLowerCase() === 'nan' || job.location === 'None') ? 'Remote / Philippines' : job.location)}</span>
          ${(job.salary && job.salary.toLowerCase() !== 'nan' && job.salary !== 'None') ? `<span class="job-salary-tag">${escapeHtml(job.salary)}</span>` : ''}
          ${skillsMatch.count > 0 ? `<span class="job-skills-matched">Match: ${escapeHtml(skillsMatch.matched.join(', '))}</span>` : ''}
          ${formatPostingDate(job.date_posted)}
        </div>

        ${descStr ? `<details class="job-description" data-job-idx="${idx}" onclick="event.stopPropagation()" ontoggle="hydrateJobDescription(this, ${idx})">
            <summary>Read saved job details</summary>
            <p class="job-description-note">Source-provided text; some sites supply only a preview.</p>
            ${descBodyHtml}
          </details>` : ''}

          ${['saved', 'applied'].includes(job.status) ? `
          <div class="application-handling-controls" onclick="event.stopPropagation()">
            <label for="handling-${job.id}">Application:</label>
            <select id="handling-${job.id}" class="stage-dropdown" onchange="changeApplicationHandling(${job.id}, this.value)">
              <option value="" ${!job.application_handling && job.status !== 'applied' ? 'selected' : ''}>No application label</option>
              <option value="in_progress" ${job.application_handling === 'in_progress' ? 'selected' : ''}>In progress</option>
              <option value="needs_human" ${job.application_handling === 'needs_human' ? 'selected' : ''}>Needs human verification</option>
              <option value="applied_ai" ${job.application_handling === 'applied_ai' ? 'selected' : ''}>Applied by AI</option>
              <option value="applied_human" ${(job.application_handling === 'applied_human' || (!job.application_handling && job.status === 'applied')) ? 'selected' : ''}>Applied by me / human</option>
            </select>
            <span id="handling-save-${job.id}" role="status"></span>
            ${job.status === 'saved' && ['needs_human', 'in_progress'].includes(job.application_handling) ? `<input type="text" class="notes-text-input" aria-label="${job.application_handling === 'in_progress' ? 'In progress notes' : 'Reason human verification is needed'}" placeholder="${job.application_handling === 'in_progress' ? 'Worker notes (e.g. AI model name, human applying)...' : 'What needs your attention?'}" value="${escapeHtml(job.notes || '')}" onblur="saveJobNotes(${job.id}, this.value)" onkeydown="if(event.key==='Enter')this.blur()"><button type="button" id="note-save-${job.id}" class="note-save-state" onclick="retryNoteSave(${job.id})">${ov?.save_state === 'failed' ? 'Failed - retry' : 'Saved'}</button>` : ''}
          </div>` : ''}
          ${isAppliedView ? `
          <div class="pipeline-card-controls" onclick="event.stopPropagation()">
            <div class="stage-select-wrapper">
              <label class="stage-label-text">Stage:</label>
              <select class="stage-dropdown" onchange="changeJobStage(${job.id}, this.value)">
                ${PIPELINE_STAGES.map(s => `
                  <option value="${s.key}" ${currentStage === s.key ? 'selected' : ''}>${s.label}</option>
                `).join('')}
              </select>
            </div>
            <div class="followup-input-wrapper" title="Set follow-up reminder date">
              <label class="stage-label-text">Follow Up:</label>
              <input type="date" class="followup-date-input"
                     value="${escapeHtml(job.follow_up_date ? job.follow_up_date.slice(0, 10) : '')}"
                     onchange="saveJobFollowUp(${job.id}, this.value)">
            </div>
            <div class="notes-input-wrapper">
              <input type="text" class="notes-text-input" placeholder="Recruiter notes or assessment deadline..."
                     value="${escapeHtml(job.notes || '')}" onblur="saveJobNotes(${job.id}, this.value)"
                     onkeydown="if(event.key==='Enter')this.blur()">
              <button type="button" id="note-save-${job.id}" class="note-save-state" aria-live="polite"
                      ${ov?.save_state === 'failed' ? '' : 'disabled'}
                      onclick="retryNoteSave(${job.id})">${ov?.save_state === 'failed' ? 'Failed - retry' : ov ? 'Pending' : 'Saved'}</button>
            </div>
          </div>
        ` : ''}
      </div>

      <div class="card-actions-cluster" onclick="event.stopPropagation()">
        <a href="${escapeHtml(safeJobUrl(job.job_url))}" target="_blank" rel="noopener noreferrer"
           class="btn-card-apply" onclick="handleApplyClick(event, ${job.id})">
          <span>${isAppliedView ? 'Open' : 'Apply'}</span>
          ${ICONS.external}
        </a>

        <button class="btn-icon-action ${job.status === 'applied' ? 'is-applied' : ''}"
                title="Mark as Applied" onclick="updateJobStatus(${job.id}, 'applied')">
          ${ICONS.check}
        </button>

        <button class="btn-icon-action ${job.status === 'saved' ? 'is-saved' : ''}"
                title="Save Opportunity" onclick="updateJobStatus(${job.id}, 'saved')">
          ${ICONS.star}
        </button>

        <button class="btn-icon-action action-dismiss"
                title="Archive Opportunity" onclick="updateJobStatus(${job.id}, 'ignored')">
          ${ICONS.dismiss}
        </button>
      </div>
    </div>
  `;
}

function renderFeedSentinelHtml() {
  if (renderedJobsCount < jobsList.length || feedHasMore) {
    const totalDisplay = feedHasMore ? Math.max(feedTotalMatches || 0, jobsList.length) : jobsList.length;
    return `
      <div id="feed-infinite-sentinel" class="feed-infinite-sentinel" aria-live="polite">
        <span class="sentinel-spinner" aria-hidden="true"></span>
        <span>Showing <strong>${renderedJobsCount}</strong> of <strong>${totalDisplay}</strong> opportunities &middot; Automatic scroll loading active</span>
      </div>
    `;
  }
  if (jobsList.length > FEED_BATCH_SIZE) {
    return `
      <div id="feed-infinite-sentinel" class="feed-infinite-sentinel is-complete">
        <span>All <strong>${jobsList.length}</strong> opportunities loaded</span>
      </div>
    `;
  }
  return '';
}

function appendRenderedJobsToDom(targetCount) {
  if (renderedJobsCount >= jobsList.length) {
    const sentinel = document.getElementById('feed-infinite-sentinel');
    if (sentinel) {
      const nextSentinelHtml = renderFeedSentinelHtml();
      if (nextSentinelHtml) sentinel.outerHTML = nextSentinelHtml;
      else sentinel.remove();
      setupFeedInfiniteScroll();
    }
    return;
  }
  const nextCount = Math.min(
    jobsList.length,
    Math.max(targetCount || (renderedJobsCount + FEED_BATCH_SIZE), renderedJobsCount + FEED_BATCH_SIZE)
  );
  if (nextCount <= renderedJobsCount) return;

  const sentinel = document.getElementById('feed-infinite-sentinel');
  if (!sentinel) {
    renderedJobsCount = nextCount;
    return;
  }

  const overrides = getLocalStatusOverrides();
  const isBulkOn = typeof bulkSelectMode !== 'undefined' && bulkSelectMode;
  const isAppliedView = currentStatus === 'applied';

  let batchHtml = '';
  for (let i = renderedJobsCount; i < nextCount; i++) {
    batchHtml += renderJobCardHtml(jobsList[i], i, overrides, isBulkOn, isAppliedView);
  }
  sentinel.insertAdjacentHTML('beforebegin', batchHtml);
  renderedJobsCount = nextCount;

  const nextSentinelHtml = renderFeedSentinelHtml();
  if (nextSentinelHtml) {
    sentinel.outerHTML = nextSentinelHtml;
  } else {
    sentinel.remove();
  }
  setupFeedInfiniteScroll();
}

function appendNextJobsBatch(targetCount) {
  if (renderedJobsCount < jobsList.length) {
    appendRenderedJobsToDom(targetCount);
  }
  const needsMoreFromServer = targetCount
    ? renderedJobsCount < targetCount
    : renderedJobsCount >= jobsList.length;
  if (needsMoreFromServer && feedHasMore && !feedLoadingMore) {
    fetchNextJobsPage(targetCount);
  }
}

function setupFeedInfiniteScroll() {
  if (feedScrollObserver) {
    feedScrollObserver.disconnect();
    feedScrollObserver = null;
  }
  if (renderedJobsCount >= jobsList.length && !feedHasMore) return;

  const sentinel = document.getElementById('feed-infinite-sentinel');
  if (!sentinel) return;

  if (typeof IntersectionObserver !== 'undefined') {
    feedScrollObserver = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        appendNextJobsBatch();
      }
    }, { root: null, rootMargin: '700px 0px', threshold: 0.01 });
    feedScrollObserver.observe(sentinel);
  }

  if (!feedScrollListenerAttached && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    feedScrollListenerAttached = true;
    window.addEventListener('scroll', () => {
      if (feedScrollRafPending || (renderedJobsCount >= jobsList.length && !feedHasMore)) return;
      feedScrollRafPending = true;
      const schedule = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn => setTimeout(fn, 16));
      schedule(() => {
        feedScrollRafPending = false;
        const s = document.getElementById('feed-infinite-sentinel');
        if (s && s.getBoundingClientRect().top <= (window.innerHeight || 800) + 700) {
          appendNextJobsBatch();
        }
      });
    }, { passive: true });
  }
}

function renderJobs(options = {}) {
  const feed = document.getElementById('job-feed');
  let headerHtml = '';
  if (currentStatus === 'saved' && currentViewMode !== 'va') {
    headerHtml = `
      <div class="va-view-header">
        <span class="va-view-text">Saved opportunities stay here until you move them.</span>
        <button type="button" class="btn-return-tech" onclick="archiveExpiredSavedJobs()" title="Archive saved jobs posted more than 7 days ago">
          Archive jobs older than 7 days
        </button>
      </div>
    `;
  }
  if (currentViewMode === 'va') {
    headerHtml = `
      <div class="va-view-header">
        <div class="va-view-info">
          <span class="va-view-badge">Remote VA Feed</span>
          <span class="va-view-text">Showing <strong>${jobsList.length}</strong> Virtual Assistant &amp; remote support opportunities.</span>
        </div>
        ${currentStatus === 'saved' ? '<button type="button" class="btn-return-tech" onclick="archiveExpiredSavedJobs()" title="Archive saved jobs posted more than 7 days ago">Archive jobs older than 7 days</button>' : ''}
        <button type="button" class="btn-return-tech" onclick="switchToTechMode()" title="Return to Software &amp; Tech Engineering jobs">
          ← Back to Tech Jobs
        </button>
      </div>
    `;
  }

  if (jobsList.length === 0) {
    renderedJobsCount = 0;
    if (feedScrollObserver) {
      feedScrollObserver.disconnect();
      feedScrollObserver = null;
    }
    feed.innerHTML = headerHtml + renderEmptyStateHtml();
    if (typeof syncWorkspaceModesUI === 'function') syncWorkspaceModesUI();
    if (typeof renderInspectorPane === 'function') renderInspectorPane();
    return;
  }

  const preserveWindow = Boolean(options && options.preserveWindow && renderedJobsCount > 0);
  renderedJobsCount = preserveWindow
    ? Math.min(jobsList.length, Math.max(FEED_BATCH_SIZE, renderedJobsCount, selectedIndex + 1))
    : Math.min(jobsList.length, Math.max(FEED_BATCH_SIZE, selectedIndex + 1));

  const overrides = getLocalStatusOverrides();
  const isBulkOn = typeof bulkSelectMode !== 'undefined' && bulkSelectMode;
  const isAppliedView = currentStatus === 'applied';

  let cardsHtml = '';
  for (let i = 0; i < renderedJobsCount; i++) {
    cardsHtml += renderJobCardHtml(jobsList[i], i, overrides, isBulkOn, isAppliedView);
  }

  feed.innerHTML = headerHtml + cardsHtml + renderFeedSentinelHtml();
  setupFeedInfiniteScroll();
  if (typeof syncWorkspaceModesUI === 'function') syncWorkspaceModesUI();
  if (typeof renderInspectorPane === 'function') renderInspectorPane();
}

// Select card by index
function selectCard(idx) {
  if (idx < 0 || idx >= jobsList.length) return;
  if (idx >= renderedJobsCount) {
    appendNextJobsBatch(idx + FEED_BATCH_SIZE);
  }
  const oldCard = document.getElementById(`job-card-${selectedIndex}`);
  if (oldCard) oldCard.classList.remove('selected');

  selectedIndex = idx;
  const newCard = document.getElementById(`job-card-${selectedIndex}`);
  if (newCard) {
    newCard.classList.add('selected');
    newCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  if (typeof renderInspectorPane === 'function') renderInspectorPane();
}

async function archiveExpiredSavedJobs() {
  while (feedHasMore) {
    const prev = feedNextOffset;
    await fetchNextJobsPage(jobsList.length + FEED_BATCH_SIZE);
    if (feedNextOffset <= prev) break;
  }
  const expired = jobsList.filter(job =>
    job.status === 'saved' && job.date_posted && getDaysSince(job.date_posted) > 7
  );
  if (!expired.length) {
    showToast('No saved jobs older than 7 days.');
    return;
  }
  if (!confirm(`Archive ${expired.length} saved job${expired.length === 1 ? '' : 's'} posted more than 7 days ago?`)) return;
  for (const job of expired) await updateJobStatus(job.id, 'ignored');
  showToast(`Archived ${expired.length} expired saved job${expired.length === 1 ? '' : 's'}.`);
}

// Apply button handler (Instant non-blocking local-first update with 1-click Undo)
function handleApplyClick(e, jobId) {
  const job = jobsList.find(j => j.id === jobId);
  if (!job) return;

  // In applied view, simply let the external link open
  if (currentStatus === 'applied' || job.status === 'applied') {
    return;
  }

  updateJobStatus(jobId, 'applied');
}

// Stage change handler
function changeJobStage(jobId, stage) {
  updateJobStatus(jobId, 'applied', null, stage);
}

// Save inline notes
function saveJobNotes(jobId, newNotes) {
  const job = jobsList.find(j => j.id === jobId);
  if (job && (job.notes || '') !== newNotes) {
    updateJobStatus(jobId, null, newNotes);
  }
}

// Save follow-up reminder date
function saveJobFollowUp(jobId, newDate) {
  const job = jobsList.find(j => j.id === jobId);
  if (job) {
    job.follow_up_date = newDate;
    updateJobStatus(jobId, null, null, null, newDate).then(() => {
      showToast(newDate ? `Follow-up set for ${newDate}.` : 'Follow-up date cleared.');
    });
  }
}

function getActiveFilterEntries() {
  const defaultDate = (['saved', 'applied'].includes(currentStatus) ? 'all' : '15days');
  const activeFilters = [];
  const tagFilterVal = document.getElementById('tag-filter')?.value || 'all';
  if (tagFilterVal !== 'all') {
    activeFilters.push({ label: `Tag: ${tagFilterVal}`, action: 'resetTagFilter()' });
  }
  const appFilterVal = document.getElementById('application-filter')?.value || 'all';
  if (appFilterVal !== 'all') {
    const appLabels = { in_progress: 'In progress', needs_human: 'Needs human', applied_ai: 'Applied by AI', applied_human: 'Applied by human', unlabeled: 'Unlabeled' };
    activeFilters.push({ label: `App: ${appLabels[appFilterVal] || appFilterVal}`, action: 'resetApplicationFilter()' });
  }
  const pipelineFilterVal = document.getElementById('pipeline-stage-filter')?.value || 'All';
  if (currentStatus === 'applied' && pipelineFilterVal !== 'All') {
    activeFilters.push({ label: `Stage: ${pipelineFilterVal}`, action: 'resetPipelineStageFilter()' });
  }
  if (searchQuery && searchQuery.trim()) {
    activeFilters.push({ label: `Search: "${searchQuery}"`, action: 'clearSearchInput()' });
  }
  if (currentRole && currentRole !== 'All') {
    activeFilters.push({ label: `Role: ${roleLabel(currentRole)}`, action: `setRole('All', document.querySelector('#role-group button[data-val="All"]'))` });
  }
  if (selectedLevels && !selectedLevels.has('All') && selectedLevels.size > 0) {
    const levelsStr = Array.from(selectedLevels).join(', ');
    activeFilters.push({ label: `Seniority: ${levelsStr}`, action: `setLevel('All', document.querySelector('#level-group button[data-val="All"]'))` });
  }
  if (currentDateFilter && currentDateFilter !== defaultDate && currentDateFilter !== 'all') {
    const dateLabels = { today: 'Today', '3days': 'Past 3 days', '7days': 'Past 7 days', '15days': 'Past 15 days' };
    const fallbackDate = ['saved', 'applied'].includes(currentStatus) ? 'all' : '15days';
    activeFilters.push({ label: `Date: ${dateLabels[currentDateFilter] || currentDateFilter}`, action: `setDateFilter('${fallbackDate}', document.querySelector('#date-group button[data-val="${fallbackDate}"]'))` });
  }
  if (currentPlatform && currentPlatform !== 'All') {
    activeFilters.push({ label: `Site: ${currentPlatform}`, action: `setPlatform('All', document.getElementById('platform-select'))` });
  }
  if (filterBySkillsOnly) {
    activeFilters.push({ label: 'Match Stack Only', action: 'toggleFilterBySkills()' });
  }
  if (hasSalaryOnly) {
    activeFilters.push({ label: 'Disclosed Salary', action: 'clearSalaryOnly()' });
  }
  if (remoteOnly) {
    activeFilters.push({ label: 'Remote Only', action: 'clearRemoteOnly()' });
  }
  if (bulacanMode) {
    activeFilters.push({ label: bulacanIncludeQC ? 'Bulacan Mode (+ Full QC)' : 'Bulacan Mode (1-Ride)', action: 'clearBulacanMode()' });
  }
  if (hideSenior) {
    activeFilters.push({ label: 'Exclude Senior', action: 'clearHideSenior()' });
  }
  return activeFilters;
}

// Interactive & Actionable Empty State
function renderEmptyStateHtml() {
  const isVa = currentViewMode === 'va';
  const activeFilters = getActiveFilterEntries();

  const chipsHtml = activeFilters.map(f => `
    <button type="button" class="empty-filter-pill" onclick="${f.action}" title="Click to remove this filter">
      <span>${escapeHtml(f.label)}</span>
      <span class="pill-remove">&times;</span>
    </button>
  `).join('');

  return `
    <div class="state-empty enhanced-empty-state">
      <div class="empty-state-icon-wrap">
        <svg class="empty-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"/>
          <line x1="21" y1="21" x2="16.65" y2="16.65"/>
          <line x1="8" y1="11" x2="14" y2="11"/>
        </svg>
      </div>
      <h3 class="empty-state-title">${isVa ? 'No Virtual Assistant opportunities match active filters' : 'No job opportunities match active criteria'}</h3>
      <p class="empty-state-desc">
        ${activeFilters.length > 0
          ? 'Your active filters narrowed the view to 0 results. You can remove individual filters below or reset everything to explore the full inventory.'
          : 'No postings are currently indexed for this view. Click "Sync Job Sites" to scan connected boards.'}
      </p>

      ${activeFilters.length > 0 ? `
        <div class="empty-active-filters">
          <span class="empty-filters-label">Active constraints</span>
          <div class="empty-pills-row">
            ${chipsHtml}
          </div>
        </div>
      ` : ''}

      <div class="empty-actions-row">
        <button type="button" class="btn-primary" onclick="resetAllFeedFilters()">
          <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="23 4 23 10 17 10"/>
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
          </svg>
          <span>Reset All Filters</span>
        </button>
        ${currentDateFilter !== '15days' && currentDateFilter !== 'all' ? `
          <button type="button" class="btn-secondary" onclick="setDateFilter('15days', document.querySelector('#date-group button[data-val=\\'15days\\']'))">
            <span>Expand to Past 15d</span>
          </button>
        ` : ''}
        ${selectedLevels && !selectedLevels.has('All') ? `
          <button type="button" class="btn-secondary" onclick="setLevel('All', document.querySelector('#level-group button[data-val=\\'All\\']'))">
            <span>All Experience Levels</span>
          </button>
        ` : ''}
        <button type="button" class="btn-secondary" onclick="triggerSync()">
          <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
            <path d="M3 3v5h5"/>
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/>
            <path d="M16 21h5v-5"/>
          </svg>
          <span>Sync Job Sites</span>
        </button>
      </div>
    </div>
  `;
}

function updateActiveFilterIndicators() {
  const defaultDate = (['saved', 'applied'].includes(currentStatus) ? 'all' : '15days');
  const appFilterVal = document.getElementById('application-filter')?.value || 'all';
    const tagFilterVal = document.getElementById('tag-filter')?.value || 'all';
  const pipelineFilterVal = document.getElementById('pipeline-stage-filter')?.value || 'All';
  const hasActive = Boolean(
    (searchQuery && searchQuery.trim()) ||
    (currentRole && currentRole !== 'All') ||
    (currentLevel && currentLevel !== 'All') ||
    (currentPlatform && currentPlatform !== 'All') ||
    (currentDateFilter && currentDateFilter !== defaultDate && currentDateFilter !== 'all') ||
    (appFilterVal !== 'all') ||
      (tagFilterVal !== 'all') ||
    (pipelineFilterVal !== 'All') ||
    filterBySkillsOnly ||
    hasSalaryOnly ||
    remoteOnly ||
    hideSenior
  );

  const clearBtn = document.getElementById('btn-clear-all-filters');
  if (clearBtn) {
    clearBtn.classList.toggle('has-active-filters', hasActive);
  }

  const summaryPill = document.getElementById('btn-summary-clear-filters');
  if (summaryPill) {
    summaryPill.style.display = hasActive ? 'inline-flex' : 'none';
  }
  if (typeof renderSummaryActivePills === 'function') renderSummaryActivePills();
}

function resetAllFeedFilters() {
  searchQuery = '';
  const searchInput = document.getElementById('search-input');
  if (searchInput) searchInput.value = '';
  const clearBtn = document.getElementById('clear-search-btn');
  if (clearBtn) clearBtn.style.display = 'none';

  const tagSelect = document.getElementById('tag-filter'); if (tagSelect) tagSelect.value = 'all';
  currentRole = 'All';
  syncRoleControls();
  document.querySelectorAll('#role-group .filter-chip').forEach(c => {
    c.classList.toggle('active', c.dataset.val === 'All');
  });

  selectedLevels.clear();
  selectedLevels.add('All');
  currentLevel = 'All';
  document.querySelectorAll('#level-group .filter-chip').forEach(c => {
    c.classList.toggle('active', c.dataset.val === 'All');
  });

  currentDateFilter = (['saved', 'applied'].includes(currentStatus) ? 'all' : '15days');
  document.querySelectorAll('#date-group .filter-chip').forEach(c => {
    c.classList.toggle('active', c.dataset.val === currentDateFilter);
  });

  currentPlatform = 'All';
  const platformSelect = document.getElementById('platform-select');
  if (platformSelect) platformSelect.value = 'All';

  const appFilter = document.getElementById('application-filter');
  if (appFilter) appFilter.value = 'all';

  const pipelineFilter = document.getElementById('pipeline-stage-filter');
  if (pipelineFilter) pipelineFilter.value = 'All';
  currentPipelineStage = 'All';

  if (filterBySkillsOnly) {
    filterBySkillsOnly = false;
    const btn = document.getElementById('filter-by-skills-btn');
    if (btn) btn.classList.remove('active');
    const chk = document.getElementById('skills-only-checkbox');
    if (chk) chk.checked = false;
  }

  if (hasSalaryOnly) {
    hasSalaryOnly = false;
    const chk = document.getElementById('salary-only-checkbox');
    if (chk) chk.checked = false;
  }

  if (remoteOnly) {
    remoteOnly = false;
    const chk = document.getElementById('remote-only-checkbox');
    if (chk) chk.checked = false;
  }

  if (bulacanMode || bulacanIncludeQC) {
    bulacanMode = false;
    bulacanIncludeQC = false;
    bulacanSubView = 'jobs';
    window.bulacanIncludeQC = false;
    loadStats();
  }

  if (hideSenior) {
    hideSenior = false;
    const chk = document.getElementById('hide-senior-checkbox');
    if (chk) chk.checked = false;
  }

  rememberViewFilters();
  persistSetting('date_filter', currentDateFilter);
  persistSetting('experience_levels', 'All');
  persistSetting('role', 'All');
  persistSetting('platform', 'All');
  persistSetting('remote_only', 'false');
  persistSetting('bulacan_mode', '0');
  persistSetting('bulacan_include_qc', '0');
  persistSetting('hide_senior', 'false');
  persistSetting('has_salary_only', 'false');
  persistSetting('filter_skills_only', 'false');
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  updateActiveFilterIndicators();
  loadJobs();
  showToast('All filters cleared.', 'info');
}

function clearGmailFilters() {
  const searchInput = document.getElementById('gmail-search-input');
  if (searchInput) searchInput.value = '';
  const catFilter = document.getElementById('gmail-category-filter');
  if (catFilter) catFilter.value = '';
  const readFilter = document.getElementById('gmail-read-filter');
  if (readFilter) readFilter.value = '';
  const matchFilter = document.getElementById('gmail-match-filter');
  if (matchFilter) matchFilter.value = '';
  if (typeof filterGmailCategory === 'function') filterGmailCategory('');
  if (typeof handleGmailSearch === 'function') handleGmailSearch('');
  if (typeof loadGmailHub === 'function') loadGmailHub();
  showToast('Gmail filters reset.', 'info');
}


function filterByTag(jobs, tagFilter) {
  if (!tagFilter || tagFilter === 'all') return jobs;
  if (tagFilter === 'untagged') {
    return jobs.filter(job => !job.notes || !job.notes.match(/\[TAG:\s*([^\]]+)\]/i));
  }
  return jobs.filter(job => {
    if (!job.notes) return false;
    const match = job.notes.match(/\[TAG:\s*([^\]]+)\]/i);
    if (!match) return false;
    const rawKey = match[1].trim().toUpperCase();
    if (tagFilter === 'CAPTCHA') {
      return rawKey.includes('CAPTCHA') || rawKey.includes('CLOUDFLARE') || rawKey.includes('TURNSTILE');
    }
    if (tagFilter === 'LOGIN_OTP') {
      return rawKey.includes('OTP') || rawKey.includes('LOGIN') || rawKey.includes('WORKDAY');
    }
    if (tagFilter === 'SCREENING') {
      return rawKey.includes('SCREENING');
    }
    if (tagFilter === 'VIDEO_REQ') {
      return rawKey.includes('VIDEO') || rawKey.includes('AUDIO') || rawKey.includes('VOICE');
    }
    if (tagFilter === 'FILE_UPLOAD') {
      return rawKey.includes('FILE') || rawKey.includes('UPLOAD') || rawKey.includes('SPEED');
    }
    if (tagFilter === 'PAYWALL_BID') {
      return rawKey.includes('PAYWALL') || rawKey.includes('BID') || rawKey.includes('CONNECT');
    }
    if (tagFilter === 'INELIGIBLE') {
      return rawKey.includes('INELIGIBLE') || rawKey.includes('OUT_OF_SCOPE') || rawKey.includes('CHECKED_SKIP');
    }
    if (tagFilter === 'ALREADY_APPLIED') {
      return rawKey.includes('APPLIED') || rawKey.includes('RECEIPT');
    }
    if (tagFilter === 'REVIEW_REQUIRED') {
      return rawKey.includes('REVIEW');
    }
    if (tagFilter === 'EXPIRED_OR_REDIRECTED') {
      return rawKey.includes('EXPIRED') || rawKey.includes('REDIRECT');
    }
    return rawKey === tagFilter;
  });
}

function handleTagFilterChange(elem) {
  rememberViewFilters();
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function resetTagFilter() {
  const sel = document.getElementById('tag-filter');
  if (sel) {
    sel.value = 'all';
    handleTagFilterChange(sel);
  }
}

function resetApplicationFilter() {
  const sel = document.getElementById('application-filter');
  if (sel) {
    sel.value = 'all';
    handleApplicationFilterChange(sel);
  }
}

function resetPipelineStageFilter() {
  const sel = document.getElementById('pipeline-stage-filter');
  if (sel) {
    sel.value = 'All';
    handlePipelineStageFilterChange(sel);
  }
}

function clearSalaryOnly() {
  hasSalaryOnly = false;
  const chk = document.getElementById('salary-only-checkbox');
  if (chk) chk.checked = false;
  persistSetting('has_salary_only', '0');
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function clearRemoteOnly() {
  remoteOnly = false;
  const chk = document.getElementById('remote-only-checkbox');
  if (chk) chk.checked = false;
  persistSetting('remote_only', '0');
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function clearHideSenior() {
  hideSenior = false;
  const chk = document.getElementById('hide-senior-checkbox');
  if (chk) chk.checked = false;
  persistSetting('hide_senior', '0');
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function filterByApplicationHandling(jobs, filter) {
  if (filter === 'all') return jobs;
  return jobs.filter(job => {
    const handling = job.application_handling || (job.status === 'applied' ? 'applied_human' : '');
    return filter === 'unlabeled' ? !handling : handling === filter;
  });
}

function needsHumanTagBadge(job) {
  if (!job.notes) return '';
  const match = job.notes.match(/\[TAG:\s*([^\]]+)\]/i);
  if (!match) return '';
  const rawKey = match[1].trim().toUpperCase();
  const tagKey = rawKey.split(/[\s\-:]+/)[0];
  const tagMap = {
    'CAPTCHA': { label: 'CAPTCHA', cls: 'badge-tag-captcha' },
    'CLOUDFLARE': { label: 'Cloudflare / CAPTCHA', cls: 'badge-tag-captcha' },
    'CLOUDFLARE_CHALLENGE': { label: 'Cloudflare / CAPTCHA', cls: 'badge-tag-captcha' },
    'LOGIN_OTP': { label: 'Login / OTP', cls: 'badge-tag-otp' },
    'SCREENING': { label: 'Screening', cls: 'badge-tag-screening' },
    'SCREENING_QUESTION': { label: 'Screening', cls: 'badge-tag-screening' },
    'VIDEO_REQ': { label: 'Video Req', cls: 'badge-tag-video' },
    'AUDIO_REQ': { label: 'Voice / Audio Req', cls: 'badge-tag-video' },
    'AUDIO_RECORDING_REQUIRED': { label: 'Voice / Audio Req', cls: 'badge-tag-video' },
    'FILE_UPLOAD': { label: 'File Upload', cls: 'badge-tag-files' },
    'PAYWALL_BID': { label: 'Connects / Bid', cls: 'badge-tag-paywall' },
    'PAYWALL_CREDITS': { label: 'Connects / Bid', cls: 'badge-tag-paywall' },
    'INELIGIBLE': { label: 'Ineligible', cls: 'badge-tag-ineligible' },
    'OUT_OF_SCOPE': { label: 'Out of Scope', cls: 'badge-tag-ineligible' },
    'OUT_OF_SCOPE_ROLE': { label: 'Out of Scope', cls: 'badge-tag-ineligible' },
    'CHECKED_SKIP': { label: 'Checked (Skip)', cls: 'badge-tag-ineligible' },
    'EXPIRED': { label: 'Expired / Link Broken', cls: 'badge-tag-ineligible' },
    'EXPIRED_OR_REDIRECTED': { label: 'Expired / Link Broken', cls: 'badge-tag-ineligible' },
    'ALREADY_APPLIED': { label: 'Already Applied', cls: 'badge-tag-applied' },
    'SUBMITTED_RECEIPT': { label: 'Already Applied', cls: 'badge-tag-applied' },
    'REVIEW_REQUIRED': { label: 'Review Required', cls: 'badge-tag-review' }
  };
  let item = tagMap[rawKey] || tagMap[tagKey];
  if (!item) {
    if (rawKey.includes('CLOUDFLARE') || rawKey.includes('CAPTCHA')) {
      item = { label: 'Cloudflare / CAPTCHA', cls: 'badge-tag-captcha' };
    } else if (rawKey.includes('AUDIO') || rawKey.includes('VOICE')) {
      item = { label: 'Voice / Audio Req', cls: 'badge-tag-video' };
    } else if (rawKey.includes('VIDEO')) {
      item = { label: 'Video Req', cls: 'badge-tag-video' };
    } else if (rawKey.includes('EXPIRED') || rawKey.includes('REDIRECT')) {
      item = { label: 'Expired / Link Broken', cls: 'badge-tag-ineligible' };
    } else if (rawKey.includes('OUT_OF_SCOPE')) {
      item = { label: 'Out of Scope', cls: 'badge-tag-ineligible' };
    } else if (rawKey.includes('OTP') || rawKey.includes('LOGIN')) {
      item = { label: 'Login / OTP', cls: 'badge-tag-otp' };
    } else {
      const cleanLabel = rawKey.replace(/_/g, ' ');
      item = { label: cleanLabel, cls: 'badge-tag-default' };
    }
  }
  return `<span class="badge-needs-human-tag ${item.cls}" title="Needs Human: ${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>`;
}

function applicationHandlingLabel(job) {
  const value = job.application_handling || (job.status === 'applied' ? 'applied_human' : '');
  return {in_progress: 'In progress', needs_human: 'Needs human verification', applied_ai: 'Applied by AI', applied_human: 'Applied by me / human'}[value] || '';
}

function handleApplicationFilterChange(elem) {
  rememberViewFilters();
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

async function changeApplicationHandling(jobId, value) {
  const job = jobsList.find(j => j.id === jobId);
  if (!job) return;
  const applied = value === 'applied_ai' || value === 'applied_human';
  await updateJobStatus(jobId, applied && job.status !== 'applied' ? 'applied' : null, null, null, null, value);
  renderJobs({ preserveWindow: true });
  const failed = getLocalStatusOverrides()[String(jobId)]?.save_state === 'failed';
  const indicator = document.getElementById(`handling-save-${jobId}`);
  if (indicator) indicator.textContent = failed ? 'Save failed - change selection to retry' : 'Saved';
  if (failed) showToast('Application label could not be saved. Please retry.');
}

// Update status via API (Optimistic in-place update with Local-First persistence & auto-retry)
async function updateJobStatus(jobId, status = null, notes = null, stage = null, followUp = null, handling = null) {
  const token = currentSessionToken;
  const storageKey = overrideStorageKey(token);
  const jobIdx = jobsList.findIndex(j => j.id === jobId);
  let targetJob = jobIdx >= 0 ? jobsList[jobIdx] : null;

  // Fallback to locally cached job object
  if (!targetJob) {
    const overrides = getLocalStatusOverrides();
    if (overrides[String(jobId)] && overrides[String(jobId)].job) {
      targetJob = overrides[String(jobId)].job;
    }
  }

  // 1. Save immediately to Local-First storage (Instant offline/idle durability)
  const overrideUpdate = {};
  if (handling === null && status === 'applied' && currentStatus !== 'applied') {
    handling = targetJob?.application_handling === 'applied_ai' ? 'applied_ai' : 'applied_human';
  }
  if (handling === null && ['new', 'saved', 'in_progress'].includes(status)) {
    handling = ['needs_human', 'in_progress'].includes(targetJob?.application_handling) ? targetJob.application_handling : '';
  }
  if (handling !== null) {
    overrideUpdate.application_handling = handling;
    if (targetJob) targetJob.application_handling = handling;
  }
  if (status !== null) overrideUpdate.status = status;
  if (notes !== null) overrideUpdate.notes = notes;
  if (stage !== null) overrideUpdate.stage = stage;
  if (followUp !== null) overrideUpdate.follow_up_date = followUp;
  if (status === 'applied') overrideUpdate.applied_at = (targetJob && targetJob.applied_at) || new Date().toISOString();
  if (targetJob) overrideUpdate.job = { ...targetJob, ...overrideUpdate };

  saveLocalStatusOverride(jobId, overrideUpdate);
  if (typeof syncJobMutationInQueryCache === 'function') {
    syncJobMutationInQueryCache(jobId, overrideUpdate, jobIdx !== -1 ? jobsList[jobIdx] : null);
  }

  // 2. In-place Optimistic UI Updates
  if (status === 'ignored') {
    const cardEl = document.getElementById(`job-card-${jobIdx}`);
    if (cardEl) {
      cardEl.classList.add('card-dismissing');
    }
    showToast('Opportunity archived.');

    if (jobIdx >= 0) {
      jobsList.splice(jobIdx, 1);
    }
    updateSummaryText(jobsList.length);

    setTimeout(() => {
      renderJobs({ preserveWindow: true });
      if (selectedIndex >= jobsList.length) {
        selectedIndex = Math.max(0, jobsList.length - 1);
      }
      selectCard(selectedIndex);
    }, 220);
  } else if (status === 'saved') {
    if (targetJob) {
      if (currentStatus === 'saved') {
        status = 'new';
        targetJob.status = 'new';
        overrideUpdate.status = 'new';
        if (targetJob) overrideUpdate.job = { ...targetJob, status: 'new' };
        saveLocalStatusOverride(jobId, overrideUpdate);
  if (typeof syncJobMutationInQueryCache === 'function') {
    syncJobMutationInQueryCache(jobId, overrideUpdate, jobIdx !== -1 ? jobsList[jobIdx] : null);
  }

        const cardEl = document.getElementById(`job-card-${jobIdx}`);
        if (cardEl) cardEl.classList.add('card-dismissing');
        showToast('Opportunity unstarred and moved back to Inbox.');
        if (jobIdx >= 0) jobsList.splice(jobIdx, 1);
        updateSummaryText(jobsList.length);
        setTimeout(() => {
          renderJobs({ preserveWindow: true });
          if (selectedIndex >= jobsList.length) {
            selectedIndex = Math.max(0, jobsList.length - 1);
          }
          selectCard(selectedIndex);
        }, 220);
      } else {
        targetJob.status = 'saved';
        const cardEl = document.getElementById(`job-card-${jobIdx}`);
        if (cardEl) cardEl.classList.add('card-dismissing');
        showToast('Opportunity saved! Moved to Saved tab.');
        if (jobIdx >= 0) jobsList.splice(jobIdx, 1);
        updateSummaryText(jobsList.length);
        setTimeout(() => {
          renderJobs({ preserveWindow: true });
          if (selectedIndex >= jobsList.length) {
            selectedIndex = Math.max(0, jobsList.length - 1);
          }
          selectCard(selectedIndex);
        }, 220);
      }
    }
  } else if (status === 'applied') {
    if (targetJob) {
      if (currentStatus === 'applied') {
        // Toggle back from Pipeline to Inbox
        targetJob.status = 'new';
        overrideUpdate.status = 'new';
        if (targetJob) overrideUpdate.job = { ...targetJob, status: 'new' };
        saveLocalStatusOverride(jobId, overrideUpdate);
  if (typeof syncJobMutationInQueryCache === 'function') {
    syncJobMutationInQueryCache(jobId, overrideUpdate, jobIdx !== -1 ? jobsList[jobIdx] : null);
  }

        const cardEl = document.getElementById(`job-card-${jobIdx}`);
        if (cardEl) cardEl.classList.add('card-dismissing');
        showToast(`Moved ${targetJob.company} back to Inbox.`, 'Undo', () => {
          updateJobStatus(jobId, 'applied');
        });
        if (jobIdx >= 0) jobsList.splice(jobIdx, 1);
        updateSummaryText(jobsList.length);
        setTimeout(() => {
          renderJobs({ preserveWindow: true });
          if (selectedIndex >= jobsList.length) {
            selectedIndex = Math.max(0, jobsList.length - 1);
          }
          selectCard(selectedIndex);
        }, 220);
      } else {
        // Mark as applied from new or saved feed
        targetJob.status = 'applied';
        targetJob.applied_at = targetJob.applied_at || new Date().toISOString();
        const prevStatus = currentStatus === 'saved' ? 'saved' : 'new';
        showToast(`Marked ${targetJob.company} as Applied! Moved to Pipeline.`, 'Undo', () => {
          updateJobStatus(jobId, prevStatus);
        });

        const cardEl = document.getElementById(`job-card-${jobIdx}`);
        if (cardEl) cardEl.classList.add('card-dismissing');
        if (jobIdx >= 0) jobsList.splice(jobIdx, 1);
        updateSummaryText(jobsList.length);
        setTimeout(() => {
          renderJobs({ preserveWindow: true });
          if (selectedIndex >= jobsList.length) {
            selectedIndex = Math.max(0, jobsList.length - 1);
          }
          selectCard(selectedIndex);
        }, 220);
      }
    }
  } else if (status === 'new') {
    if (targetJob) {
      targetJob.status = 'new';
      if (currentStatus === 'applied' || currentStatus === 'saved') {
        const cardEl = document.getElementById(`job-card-${jobIdx}`);
        if (cardEl) cardEl.classList.add('card-dismissing');
        if (jobIdx >= 0) jobsList.splice(jobIdx, 1);
        updateSummaryText(jobsList.length);
        setTimeout(() => {
          renderJobs({ preserveWindow: true });
          if (selectedIndex >= jobsList.length) {
            selectedIndex = Math.max(0, jobsList.length - 1);
          }
          selectCard(selectedIndex);
        }, 220);
      }
    }
  } else if (stage !== null && targetJob) {
    targetJob.pipeline_stage = stage;
    showToast(`Stage updated to ${stage.replace('_', ' ')}.`);
  } else if (notes !== null && targetJob) {
    targetJob.notes = notes;
  } else if (followUp !== null && targetJob) {
    targetJob.follow_up_date = followUp;
  }

  renderNoteSaveState(jobId);
  const saved = await flushJobOverride(jobId, token);
  if (saved && token === currentSessionToken) loadStats();
}

async function retryNoteSave(jobId) {
  const overrides = getLocalStatusOverrides();
  if (!overrides[String(jobId)]) return;
  overrides[String(jobId)].save_state = 'pending';
  localStorage.setItem(overrideStorageKey(), JSON.stringify(overrides));
  renderNoteSaveState(jobId);
  await flushJobOverride(jobId);
}

let syncCompletionPending = false;

// Trigger Sync (Non-blocking Background Execution with Live Polling)
async function triggerSync(action = 'restart') {
  if (currentUserRole !== 'admin') {
    showToast('🔒 Only Admin can harvest and add new opportunities to the system. As a guest, you can explore, filter, and save opportunities!');
    return;
  }
  if (bulacanMode && typeof triggerBulacanHeaderScrape === 'function') {
    return triggerBulacanHeaderScrape(action);
  }

  // Handle Pause
  if (action === 'pause') {
    try {
      showToast('⏸️ Pausing scraper...');
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pause' })
      });
      await res.json();
      showToast('⏸️ Scraper paused.');
      await fetchSyncTelemetry();
    } catch (err) {
      showToast(`Could not pause: ${err.message}`);
    }
    return;
  }

  // Handle Stop
  if (action === 'stop') {
    try {
      showToast('⏹️ Stopping scraper...');
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop' })
      });
      await res.json();
      showToast('⏹️ Scraper stopped.');
      stopSyncIndicator();
      await fetchSyncTelemetry();
    } catch (err) {
      showToast(`Could not stop: ${err.message}`);
    }
    return;
  }

  const btn = document.getElementById('sync-btn');
  const spinner = document.getElementById('sync-spinner');
  const txt = document.getElementById('sync-text');
  const stackInput = document.getElementById('user-stack-input');
  const rawKws = stackInput ? stackInput.value.trim() : '';
  const keywords = rawKws ? rawKws.split(',').map(s => s.trim()).filter(Boolean) : null;

  if (action !== 'restart' && btn && btn.classList.contains('is-running')) {
    showToast('Job site sync is already running in the background.');
    return;
  }

  if (action === 'restart') {
    showToast('🔄 Starting fresh scrape cycle from 0%...');
  } else if (action === 'resume') {
    showToast('▶️ Resuming scraper...');
  }

  if (btn) btn.classList.add('is-running');
  if (spinner) spinner.classList.add('is-spinning');
  if (txt) txt.textContent = 'Syncing...';

  const playBtn = document.getElementById('btn-sync-play');
  const playTxt = document.getElementById('play-text');
  if (playBtn) {
    playBtn.classList.add('is-running');
    playBtn.classList.remove('is-highlighted');
  }
  if (playTxt) playTxt.textContent = 'Syncing...';

  const syncToken = currentSessionToken;
  let sessionAdded = 0;
  try {
    while (syncToken === currentSessionToken && currentUserRole === 'admin') {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords, background: true, action })
      });
      let data;
      try {
        data = await res.json();
      } catch (_) {
        throw new Error(`Sync failed (${res.status}): the server did not return a valid response.`);
      }

      if (!res.ok || data.status === 'error') {
        throw new Error(data.error || `Sync failed (${res.status})`);
      }
      if (syncToken !== currentSessionToken || currentUserRole !== 'admin') return;
      if (data.execution) {
        ++telemetryDataGeneration;
        telemetryRequest = null;
        startSyncPoller();
        await fetchSyncTelemetry();
        showToast(action === 'restart'
          ? 'Restart saved. Workers will follow the new cycle when they connect.'
          : 'Sync saved. Waiting for the assigned worker.');
        return;
      }
      if (data.local_request && ['queued', 'running'].includes(data.local_request.status)) {
        showToast('Sync accepted by the local worker on this PC. Keep the PC awake while it runs.');
        startSyncPoller();
        return;
      }
      if (data.cloud_run && ['queued', 'running', 'waiting'].includes(data.cloud_run.status)) {
        showToast('Cloud sync accepted. You can close this tab or laptop.');
        startSyncPoller();
        return;
      }
      if (data.progress) {
        sessionAdded += data.added || 0;
        if (typeof renderTelemetry === 'function') renderTelemetry(data);
        if ((data.added || 0) > 0 && typeof invalidateStaleQueryCaches === 'function') {
          await invalidateStaleQueryCaches();
        }
        await loadStats();
        await loadJobs({ bypassCache: (data.added || 0) > 0 });
        if (data.progress.has_more && data.progress.can_continue === true) {
          if (txt) txt.textContent = 'Continuing sync...';
          continue;
        }
        stopSyncIndicator();
        showToast(batchSyncMessage({ ...data, added: sessionAdded }));
        return;
      }
      if (data.status === 'ok') {
        stopSyncIndicator();
        showToast(`Sync complete! +${data.added || 0} new jobs.`);
        if (typeof invalidateStaleQueryCaches === 'function') await invalidateStaleQueryCaches();
        await loadStats();
        await loadJobs({ bypassCache: true });
        return;
      }
      if (data.status === 'already_syncing') {
        showToast('Job site sync is already running in the background.');
      } else {
        showToast('Job site sync started in the background.');
      }

      startSyncPoller();
      return;
    }
  } catch (err) {
    showToast(`Could not trigger sync: ${err.message}`);
    stopSyncIndicator();
  }
}

function startSyncPoller() {
  syncCompletionPending = true;
  clearTimeout(telemetryTimer);
  ++telemetryPollGeneration;
  if (currentUserRole && document.visibilityState !== 'hidden') {
    telemetryTimer = setTimeout(startTelemetryPolling, 5000);
  }
}

function checkSyncCompletion(data) {
  if (!syncCompletionPending || data.is_syncing) return;
  syncCompletionPending = false;
  stopSyncIndicator();
  if (data.last_result?.status === 'error') {
    showToast(`Sync failed: ${data.last_result.error || 'Database ingestion failed'}`);
    return;
  }
  const added = data.last_result?.added ?? 0;
  const skipped = data.last_result?.skipped ?? 0;
  if (data.last_result?.progress) {
    showToast(batchSyncMessage(data.last_result));
  } else if (data.last_result?.status === 'partial') {
    showToast(`Sync finished: ${added} new jobs found. Some sites were unavailable; check Logs.`);
  } else {
    showToast(`Sync complete: ${added} new jobs found, ${skipped} existing listings updated.`);
  }
  if (typeof invalidateStaleQueryCaches === 'function') {
    invalidateStaleQueryCaches().then(() => {
      loadStats();
      loadJobs({ bypassCache: true });
    });
  } else {
    loadStats();
    loadJobs({ bypassCache: true });
  }
}

function batchSyncMessage(result) {
  const progress = result.progress;
  const coverage = `${progress.completed_searches}/${progress.total_searches} keyword-board searches saved`;
  const next = !progress.has_more ? progress.unfinished ? 'Cycle finished (Partial). Unavailable sources are deferred; Sync now starts fresh.' : 'Cycle complete.' : 'Continuing available searches.';
  return `Batch saved: +${result.added || 0} jobs. ${coverage}. ${next}${result.status === 'partial' ? ' Some searches need retry; check Logs.' : ''}`;
}

function stopSyncIndicator() {
  const btn = document.getElementById('sync-btn');
  const spinner = document.getElementById('sync-spinner');
  const txt = document.getElementById('sync-text');
  if (btn) btn.classList.remove('is-running');
  if (spinner) spinner.classList.remove('is-spinning');
  if (txt) txt.textContent = 'Sync now';
  const playBtn = document.getElementById('btn-sync-play');
  const playTxt = document.getElementById('play-text');
  if (playBtn) playBtn.classList.remove('is-running');
  if (playTxt) playTxt.textContent = 'Resume';
}

// Keyboard navigation
function setupKeyboardNavigation() {
  document.addEventListener('keydown', (e) => {
    const setModal = document.getElementById('settings-modal');
    if (setModal && setModal.style.display !== 'none') {
      if (e.key === 'Escape') {
        toggleSettingsModal();
      }
      return;
    }

    const pvModal = document.getElementById('portfolio-views-modal');
    if (pvModal && pvModal.style.display !== 'none') {
      if (e.key === 'Escape') {
        togglePortfolioViewsModal();
      }
      return;
    }

    const syncModal = document.getElementById('sync-activity');
    if (syncModal && syncModal.style.display && syncModal.style.display !== 'none') {
      if (e.key === 'Escape') {
        toggleSyncLogModal(false);
      }
      return;
    }

    // Check if Gmail Message Viewer modal is open
    const gmailModal = document.getElementById('gmail-message-modal');
    if (gmailModal && gmailModal.style.display !== 'none') {
      if (e.key === 'Escape') {
        closeGmailMessageViewer();
        return;
      }
      if (e.key === 'ArrowLeft') {
        navigateGmailMessage(-1);
        return;
      }
      if (e.key === 'ArrowRight') {
        navigateGmailMessage(1);
        return;
      }
      return;
    }

    const tag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      if (e.key === 'Escape') {
        document.activeElement.blur();
        const drawer = document.getElementById('stack-drawer');
        if (drawer && drawer.style.display !== 'none') drawer.style.display = 'none';
      }
      return;
    }

    if (e.key === 'Escape') {
      const drawer = document.getElementById('stack-drawer');
      if (drawer && drawer.style.display !== 'none') drawer.style.display = 'none';
      return;
    }

    if (tag === 'button' || tag === 'a' || document.activeElement?.isContentEditable) return;

    if (e.key === '/') {
      e.preventDefault();
      const s = document.getElementById('search-input');
      if (s) s.focus();
      return;
    }

    if (jobsList.length === 0) return;
    const selectedJob = jobsList[selectedIndex];

    if (e.key === 'j' || e.key === 'ArrowDown') {
      e.preventDefault();
      selectCard(Math.min(selectedIndex + 1, jobsList.length - 1));
    } else if (e.key === 'k' || e.key === 'ArrowUp') {
      e.preventDefault();
      selectCard(Math.max(selectedIndex - 1, 0));
    } else if (e.key === 'a' || e.key === 'Enter') {
      if (selectedJob) {
        e.preventDefault();
        window.open(safeJobUrl(selectedJob.job_url), '_blank', 'noopener,noreferrer');
        if (currentStatus !== 'applied' && selectedJob.status !== 'applied') {
          const prevStatus = selectedJob.status || 'new';
          updateJobStatus(selectedJob.id, 'applied');
          showToast(`Marked ${selectedJob.company} as Applied. Moved to Pipeline.`, 'Undo', () => {
            updateJobStatus(selectedJob.id, prevStatus);
          });
        }
      }
    } else if (e.key === 'p') {
      if (selectedJob) {
        e.preventDefault();
        copyTailoredPitch(selectedJob.id);
      }
    } else if (e.key === 's') {
      if (selectedJob) {
        e.preventDefault();
        updateJobStatus(selectedJob.id, 'saved');
      }
    } else if (e.key === 'x') {
      if (selectedJob) {
        e.preventDefault();
        updateJobStatus(selectedJob.id, 'ignored');
      }
    }
  });
}

// Filter button handlers
function setStatus(status, elem) {
  if (status === 'gmail' && currentUserRole !== 'admin') return;
  if (status === 'va') {
    switchToVAMode(elem);
    return;
  }
  rememberViewFilters();
  currentViewMode = 'tech';
  currentStatus = status;

  const gmailContainer = document.getElementById('gmail-hub-container');
  const controlDeck = document.querySelector('.control-deck');
  const jobFeed = document.getElementById('job-feed');
  const feedWorkspace = document.getElementById('feed-workspace');
  const bulkBar = document.getElementById('bulk-action-bar');
  const pipelineHeader = document.getElementById('pipeline-hub-header');
  const syncActivity = document.getElementById('sync-activity');
  const stageFilterRow = document.getElementById('pipeline-stage-filter-row');
  if (typeof selectedJobIds !== 'undefined') selectedJobIds.clear();

  document.querySelectorAll('.status-nav .status-tab').forEach(t => t.classList.remove('active'));
  if (elem) elem.classList.add('active');

  if (status === 'gmail') {
    if (elem) elem.scrollIntoView({block: 'nearest', inline: 'nearest'});
    if (controlDeck) controlDeck.style.display = 'none';
    if (jobFeed) jobFeed.style.display = 'none';
    if (feedWorkspace) feedWorkspace.style.display = 'none';
    if (bulkBar) bulkBar.hidden = true;
    if (pipelineHeader) pipelineHeader.style.display = 'none';
    if (syncActivity) syncActivity.style.display = 'none';
    if (stageFilterRow) stageFilterRow.style.display = 'none';
    if (gmailContainer) gmailContainer.style.display = 'block';
    persistSetting('status', 'gmail');
    loadGmailHub();
    return;
  }

  // Restore main workspace when navigating away from Gmail
  if (gmailContainer) gmailContainer.style.display = 'none';
  if (controlDeck) controlDeck.style.display = '';
  if (feedWorkspace) feedWorkspace.style.display = '';
  if (jobFeed) jobFeed.style.display = '';

  restoreViewFilters();
  persistSetting('status', status);

  syncFilterControlsUI();
  loadJobs();
}

function updateBackToTop() {
  const button = document.getElementById('back-to-top');
  if (button) button.hidden = !currentUserRole || window.scrollY < 500;
}
function scrollBackToTop() {
  window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}
if (typeof window.addEventListener === 'function') window.addEventListener('scroll', updateBackToTop, { passive: true });

function setLevel(level, elem) {
  const target = level || 'All';
  selectedLevels.clear();
  selectedLevels.add(target);
  currentLevel = target;

  // Update active UI classes on chips: single-select exclusivity
  document.querySelectorAll('#level-group .filter-chip').forEach(c => {
    const val = c.getAttribute('data-val');
    c.classList.toggle('active', val === target);
  });

  persistSetting('experience_levels', currentLevel);
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function setRole(role, elem) {
  currentViewMode = 'tech';
  currentRole = role;
  persistSetting('role', role);
  document.querySelectorAll('#role-group .filter-chip').forEach(c => c.classList.remove('active'));
  if (elem) elem.classList.add('active');
  syncFilterControlsUI();
  loadJobs();
}

function setPlatform(platform, elem) {
  currentPlatform = platform;
  persistSetting('platform', platform);
  document.querySelectorAll('#platform-group .filter-chip').forEach(c => c.classList.remove('active'));
  if (elem) elem.classList.add('active');
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  showToast(`Filtered feed to ${platform === 'All' ? 'All connected job sites' : platform}.`);
  loadJobs();
}

function filterByPlatformDirect(platform, event) {
  if (event) event.stopPropagation();
  currentPlatform = platform;
  persistSetting('platform', platform);
  syncFilterControlsUI();
  showToast(`Filtered feed to ${platform}.`);
  loadJobs();
}

function setDateFilter(filter, elem) {
  currentDateFilter = filter;
  persistSetting('date_filter', filter);
  document.querySelectorAll('#date-group .filter-chip').forEach(c => c.classList.remove('active'));
  if (elem) elem.classList.add('active');
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function formatPostingDate(dateStr) {
  if (!dateStr || !dateStr.trim()) return '<span class="badge-date">Recently</span>';
  const clean = dateStr.slice(0, 10);
  const todayStr = new Date().toISOString().slice(0, 10);
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const yesterdayStr = d.toISOString().slice(0, 10);

  if (clean === todayStr) {
    return `<span class="badge-date date-today">Today</span>`;
  } else if (clean === yesterdayStr) {
    return `<span class="badge-date date-recent">Yesterday</span>`;
  }

  try {
    const postDate = new Date(clean + 'T00:00:00');
    const now = new Date();
    const diffDays = Math.floor((now - postDate) / (1000 * 60 * 60 * 24));
    if (diffDays >= 2 && diffDays <= 7) {
      return `<span class="badge-date date-recent">${diffDays}d ago</span>`;
    } else if (diffDays > 7 && diffDays <= 30) {
      return `<span class="badge-date">${diffDays}d ago</span>`;
    }
  } catch (e) {}

  return `<span class="badge-date">${escapeHtml(clean)}</span>`;
}

function toggleHideSenior(checkbox) {
  hideSenior = checkbox.checked;
  persistSetting('hide_senior', hideSenior ? '1' : '0');
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function toggleSalaryOnly(checkbox) {
  hasSalaryOnly = checkbox.checked;
  persistSetting('has_salary_only', hasSalaryOnly ? '1' : '0');
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function toggleRemoteOnly(checkbox) {
  remoteOnly = checkbox.checked;
  persistSetting('remote_only', remoteOnly ? '1' : '0');
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadJobs();
}

function toggleBulacanModeButton() {
  bulacanMode = !bulacanMode;
  if (!bulacanMode) {
    bulacanIncludeQC = false;
    bulacanSubView = 'jobs';
    persistSetting('bulacan_include_qc', '0');
  }
  window.bulacanIncludeQC = bulacanIncludeQC;
  persistSetting('bulacan_mode', bulacanMode ? '1' : '0');
  syncFilterControlsUI();
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadStats();
  loadJobs();
  if (bulacanMode && typeof pollBulacanHeaderScrape === 'function') {
    pollBulacanHeaderScrape();
  } else if (typeof fetchSyncTelemetry === 'function') {
    fetchSyncTelemetry();
  }
}

function toggleBulacanIncludeQCButton() {
  bulacanIncludeQC = !bulacanIncludeQC;
  window.bulacanIncludeQC = bulacanIncludeQC;
  persistSetting('bulacan_include_qc', bulacanIncludeQC ? '1' : '0');
  syncFilterControlsUI();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadStats();
  loadJobs();
}

function toggleBulacanMode(checkbox) {
  bulacanMode = Boolean(checkbox && checkbox.checked);
  if (!bulacanMode) {
    bulacanIncludeQC = false;
    bulacanSubView = 'jobs';
    persistSetting('bulacan_include_qc', '0');
  }
  window.bulacanIncludeQC = bulacanIncludeQC;
  persistSetting('bulacan_mode', bulacanMode ? '1' : '0');
  syncFilterControlsUI();
  if (typeof syncPresetSelect === 'function') syncPresetSelect();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadStats();
  loadJobs();
}

function setBulacanSubView(view) {
  bulacanSubView = view === 'companies' ? 'companies' : 'jobs';
  syncFilterControlsUI();
  loadJobs();
}

function toggleBulacanIncludeQC(checkbox) {
  bulacanIncludeQC = Boolean(checkbox && checkbox.checked);
  window.bulacanIncludeQC = bulacanIncludeQC;
  persistSetting('bulacan_include_qc', bulacanIncludeQC ? '1' : '0');
  syncFilterControlsUI();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadStats();
  loadJobs();
}

function clearBulacanMode() {
  bulacanMode = false;
  bulacanIncludeQC = false;
  bulacanSubView = 'jobs';
  window.bulacanIncludeQC = false;
  persistSetting('bulacan_mode', '0');
  persistSetting('bulacan_include_qc', '0');
  syncFilterControlsUI();
  if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
  loadStats();
  loadJobs();
  if (typeof fetchSyncTelemetry === 'function') fetchSyncTelemetry();
}

function updateClearSearchBtn() {
  const btn = document.getElementById('clear-search-btn');
  const input = document.getElementById('search-input');
  if (btn && input) {
    btn.style.display = input.value.trim() ? 'block' : 'none';
  }
}

function clearSearchInput() {
  const input = document.getElementById('search-input');
  if (input) {
    input.value = '';
    searchQuery = '';
    rememberViewFilters();
    updateClearSearchBtn();
    if (typeof syncPresetSelect === 'function') syncPresetSelect();
    if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
    input.focus();
    loadJobs();
  }
}

function handleSearchInput() {
  updateClearSearchBtn();
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    searchQuery = document.getElementById('search-input').value.trim();
    rememberViewFilters();
    if (typeof syncPresetSelect === 'function') syncPresetSelect();
    if (typeof updateActiveFilterIndicators === 'function') updateActiveFilterIndicators();
    loadJobs();
  }, 220);
}

function updateSummaryText(count) {
  const countEl = document.getElementById('search-count');
  const ctxEl = document.getElementById('summary-context');
  if (countEl) {
    countEl.textContent = `${count} opportunities found`;
  }
  if (ctxEl) {
    if (currentViewMode === 'va') {
      ctxEl.textContent = 'Track: Remote Virtual Assistant';
    } else {
      ctxEl.textContent = '';
    }
  }
  if (typeof renderSummaryActivePills === 'function') renderSummaryActivePills();
}

function renderSummaryActivePills() {
  const container = document.getElementById('summary-active-pills');
  if (!container) return;
  if (currentViewMode === 'va') {
    container.innerHTML = '';
    return;
  }
  const activeFilters = typeof getActiveFilterEntries === 'function' ? getActiveFilterEntries() : [];
  container.innerHTML = activeFilters.map(f => `
    <button type="button" class="summary-active-pill" onclick="${f.action}" title="Remove ${escapeHtml(f.label)}">
      <span>${escapeHtml(f.label)}</span>
      <span class="pill-remove" aria-hidden="true">&times;</span>
    </button>
  `).join('');
}

function toggleFilterDeckCollapse(forceState) {
  isFilterDeckCollapsed = typeof forceState === 'boolean' ? forceState : !isFilterDeckCollapsed;
  localStorage.setItem('job_accel_filter_deck_collapsed', isFilterDeckCollapsed ? '1' : '0');
  syncFilterDeckCollapseUI();
}

function syncFilterDeckCollapseUI() {
  const strip = document.getElementById('filter-strip');
  const btn = document.getElementById('btn-toggle-filter-deck');
  const label = document.getElementById('filter-deck-toggle-label');
  if (strip) {
    strip.classList.toggle('is-collapsed', isFilterDeckCollapsed);
    strip.hidden = isFilterDeckCollapsed;
  }
  if (btn) {
    btn.classList.toggle('active', isFilterDeckCollapsed);
    btn.setAttribute('aria-expanded', String(!isFilterDeckCollapsed));
  }
  if (label) {
    label.textContent = isFilterDeckCollapsed ? 'Show Filters' : 'Hide Filters';
  }
}

const QUICK_FILTER_PRESETS = {
  junior_dev: { label: 'Junior Software & Mobile (7d)', role: 'Web/Software Dev', level: 'Junior / Entry', date: '7days', platform: 'All', hideSenior: true, remoteOnly: false, hasSalaryOnly: false },
  direct_client: { label: 'Direct Clients · OnlineJobs.ph (7d)', role: 'All', level: 'All', date: '7days', platform: 'OnlineJobs.ph', hideSenior: false, remoteOnly: false, hasSalaryOnly: false },
  qa_testing: { label: 'QA & Testing Roles (15d)', role: 'QA / Testing', level: 'All', date: '15days', platform: 'All', hideSenior: false, remoteOnly: false, hasSalaryOnly: false },
  it_support: { label: 'IT, Cloud & Support (15d)', role: 'IT / Cloud / Infrastructure', level: 'All', date: '15days', platform: 'All', hideSenior: false, remoteOnly: false, hasSalaryOnly: false },
  ai_dev: { label: 'AI, LLM & Agent Dev (15d)', role: 'AI Development', level: 'All', date: '15days', platform: 'All', hideSenior: false, remoteOnly: false, hasSalaryOnly: false },
};
let customFilterPresets = {};

function presetEsc(str) {
  return typeof escapeHtml === 'function' ? escapeHtml(str) : String(str ?? '');
}

function normalizeCustomPresetEntry(rawEntry) {
  if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) return null;
  const label = String(rawEntry.label || '').trim().slice(0, 48);
  if (!label) return null;
  const entry = {
    label,
    role: String(rawEntry.role || 'All'),
    level: String(rawEntry.level || 'All'),
    date: String(rawEntry.date || 'all'),
    platform: String(rawEntry.platform || 'All'),
    hideSenior: Boolean(rawEntry.hideSenior),
    remoteOnly: Boolean(rawEntry.remoteOnly),
    hasSalaryOnly: Boolean(rawEntry.hasSalaryOnly),
  };
  if (rawEntry.filterBySkillsOnly !== undefined) entry.filterBySkillsOnly = Boolean(rawEntry.filterBySkillsOnly);
  if (rawEntry.search !== undefined) entry.search = String(rawEntry.search || '').trim();
  if (rawEntry.application !== undefined) entry.application = String(rawEntry.application || 'all');
  if (rawEntry.tag !== undefined) entry.tag = String(rawEntry.tag || 'all');
  if (rawEntry.stage !== undefined) entry.stage = String(rawEntry.stage || 'All');
  return entry;
}

function hydrateCustomPresets(raw) {
  let parsed = {};
  if (typeof raw === 'string' && raw.trim()) {
    try { parsed = JSON.parse(raw); } catch (_) { parsed = {}; }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    parsed = raw;
  }
  const next = {};
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [k, v] of Object.entries(parsed)) {
      const normalized = normalizeCustomPresetEntry(v);
      if (normalized) next[String(k)] = normalized;
    }
  }
  customFilterPresets = next;
  if (typeof currentUserRole !== 'undefined' && currentUserRole !== 'guest' && typeof localStorage !== 'undefined') {
    try { localStorage.setItem('job_accel_custom_presets', JSON.stringify(customFilterPresets)); } catch (_) {}
  }
  renderPresetSelectOptions();
}

function renderPresetSelectOptions() {
  const sel = document.getElementById('filter-preset-select');
  if (!sel) return;
  const customEntries = Object.entries(customFilterPresets);
  const builtInHtml = Object.entries(QUICK_FILTER_PRESETS)
    .map(([k, p]) => `<option value="${presetEsc(k)}">${presetEsc(p.label)}</option>`)
    .join('');
  let optionsHtml = '<option value="">Custom filter view</option>';
  if (customEntries.length > 0) {
    const customHtml = customEntries
      .map(([k, p]) => `<option value="${presetEsc(k)}">${presetEsc(p.label)}</option>`)
      .join('');
    optionsHtml += `<optgroup label="My Saved Templates">${customHtml}</optgroup><optgroup label="Built-in Presets">${builtInHtml}</optgroup>`;
  } else {
    optionsHtml += builtInHtml;
  }
  optionsHtml += '<option value="__save_new__">+ Save current filters as template...</option>';
  const prevVal = sel.value;
  sel.innerHTML = optionsHtml;
  if (prevVal && (customFilterPresets[prevVal] || QUICK_FILTER_PRESETS[prevVal])) {
    sel.value = prevVal;
  } else {
    sel.value = '';
  }
}

function presetMatchesCurrentState(p) {
  if (!p || typeof p !== 'object') return false;
  const curRole = currentRole || 'All';
  const curLevel = currentLevel || 'All';
  const curDate = currentDateFilter || 'all';
  const curPlatform = currentPlatform || 'All';
  if (
    curRole !== (p.role || 'All') ||
    curLevel !== (p.level || 'All') ||
    curDate !== (p.date || 'all') ||
    curPlatform !== (p.platform || 'All') ||
    Boolean(hideSenior) !== Boolean(p.hideSenior) ||
    Boolean(remoteOnly) !== Boolean(p.remoteOnly) ||
    Boolean(hasSalaryOnly) !== Boolean(p.hasSalaryOnly)
  ) {
    return false;
  }
  if (p.filterBySkillsOnly !== undefined && Boolean(filterBySkillsOnly) !== Boolean(p.filterBySkillsOnly)) {
    return false;
  }
  const curSearch = typeof searchQuery !== 'undefined' ? String(searchQuery || '').trim() : '';
  if (p.search !== undefined && curSearch !== String(p.search || '').trim()) {
    return false;
  }
  const curApp = document.getElementById('application-filter')?.value || 'all';
  if (p.application !== undefined && curApp !== String(p.application || 'all')) {
    return false;
  }
  const curTag = (typeof currentStatus !== 'undefined' && currentStatus === 'saved')
    ? (document.getElementById('tag-filter')?.value || 'all')
    : 'all';
  if (p.tag !== undefined && curTag !== String(p.tag || 'all')) {
    return false;
  }
  const curStage = (typeof currentStatus !== 'undefined' && currentStatus === 'applied')
    ? (document.getElementById('pipeline-stage-filter')?.value || (typeof currentPipelineStage !== 'undefined' ? currentPipelineStage : 'All') || 'All')
    : 'All';
  if (p.stage !== undefined && curStage !== String(p.stage || 'All')) {
    return false;
  }
  return true;
}

function applyQuickFilterPreset(key) {
  if (key === '__save_new__') {
    syncPresetSelect();
    toggleCustomPresetForm(true);
    return;
  }
  const p = (key && (customFilterPresets[key] || QUICK_FILTER_PRESETS[key])) || null;
  if (!p) {
    syncPresetSelect();
    return;
  }
  currentViewMode = 'tech';
  currentRole = p.role || 'All';
  currentLevel = p.level || 'All';
  if (typeof selectedLevels !== 'undefined' && selectedLevels instanceof Set) {
    selectedLevels.clear();
    String(currentLevel).split(',').map(s => s.trim()).filter(Boolean).forEach(lvl => selectedLevels.add(lvl));
    if (selectedLevels.size === 0) selectedLevels.add('All');
  }
  currentDateFilter = p.date || '15days';
  currentPlatform = p.platform || 'All';
  hideSenior = Boolean(p.hideSenior);
  remoteOnly = Boolean(p.remoteOnly);
  hasSalaryOnly = Boolean(p.hasSalaryOnly);
  if (p.filterBySkillsOnly !== undefined) {
    filterBySkillsOnly = Boolean(p.filterBySkillsOnly);
    if (typeof persistSetting === 'function') persistSetting('filter_skills_only', filterBySkillsOnly ? '1' : '0');
  }
  if (p.search !== undefined && typeof searchQuery !== 'undefined') {
    searchQuery = String(p.search || '');
    const searchInput = document.getElementById('search-input');
    if (searchInput) searchInput.value = searchQuery;
    if (typeof updateClearSearchBtn === 'function') updateClearSearchBtn();
  }
  if (p.application !== undefined) {
    const appSelect = document.getElementById('application-filter');
    if (appSelect) appSelect.value = p.application || 'all';
  }
  if (p.tag !== undefined) {
    const tagSelect = document.getElementById('tag-filter');
    if (tagSelect) tagSelect.value = p.tag || 'all';
  }
  if (p.stage !== undefined) {
    if (typeof currentPipelineStage !== 'undefined') currentPipelineStage = p.stage || 'All';
    const stageSelect = document.getElementById('pipeline-stage-filter');
    if (stageSelect) stageSelect.value = p.stage || 'All';
  }
  if (typeof rememberViewFilters === 'function') rememberViewFilters();
  if (typeof persistSetting === 'function') {
    persistSetting('role', currentRole);
    persistSetting('experience_levels', currentLevel);
    persistSetting('date_filter', currentDateFilter);
    persistSetting('platform', currentPlatform);
    persistSetting('hide_senior', hideSenior ? '1' : '0');
    persistSetting('remote_only', remoteOnly ? '1' : '0');
    persistSetting('has_salary_only', hasSalaryOnly ? '1' : '0');
  }
  if (typeof syncFilterControlsUI === 'function') syncFilterControlsUI();
  syncPresetSelect(key);
  if (typeof loadJobs === 'function') loadJobs();
}

function toggleCustomPresetForm(forceOpen) {
  const form = document.getElementById('custom-preset-form');
  const input = document.getElementById('custom-preset-name');
  const sel = document.getElementById('filter-preset-select');
  if (!form) return;
  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : Boolean(form.hidden);
  form.hidden = !shouldOpen;
  if (shouldOpen && input) {
    const activeKey = sel?.value || '';
    input.value = activeKey && customFilterPresets[activeKey] ? customFilterPresets[activeKey].label : '';
    input.focus?.();
    input.select?.();
  }
}

function handleCustomPresetKeyDown(event) {
  if (event.key === 'Enter') {
    event.preventDefault();
    saveCurrentAsCustomPreset();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    toggleCustomPresetForm(false);
  }
}

function saveCurrentAsCustomPreset(explicitName) {
  const input = document.getElementById('custom-preset-name');
  const cleanName = String(explicitName !== undefined ? explicitName : (input?.value || '')).trim().slice(0, 48);
  if (!cleanName) {
    if (typeof showToast === 'function') showToast('Enter a template name first.');
    input?.focus?.();
    return;
  }
  const existingKey = Object.keys(customFilterPresets).find(
    k => String(customFilterPresets[k]?.label || '').toLowerCase() === cleanName.toLowerCase()
  );
  const baseSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'template';
  let key = existingKey || `custom_${baseSlug}`;
  if (!existingKey && customFilterPresets[key]) {
    let suffix = 2;
    while (customFilterPresets[`custom_${baseSlug}_${suffix}`]) suffix++;
    key = `custom_${baseSlug}_${suffix}`;
  }
  const curApp = document.getElementById('application-filter')?.value || 'all';
  const curTag = (typeof currentStatus !== 'undefined' && currentStatus === 'saved')
    ? (document.getElementById('tag-filter')?.value || 'all')
    : 'all';
  const curStage = (typeof currentStatus !== 'undefined' && currentStatus === 'applied')
    ? (document.getElementById('pipeline-stage-filter')?.value || (typeof currentPipelineStage !== 'undefined' ? currentPipelineStage : 'All') || 'All')
    : 'All';
  const candidateEntry = {
    label: cleanName,
    role: currentRole || 'All',
    level: currentLevel || 'All',
    date: currentDateFilter || 'all',
    platform: currentPlatform || 'All',
    hideSenior: Boolean(hideSenior),
    remoteOnly: Boolean(remoteOnly),
    hasSalaryOnly: Boolean(hasSalaryOnly),
    filterBySkillsOnly: Boolean(filterBySkillsOnly),
    search: typeof searchQuery !== 'undefined' ? String(searchQuery || '').trim() : '',
    application: curApp,
    tag: curTag,
    stage: curStage,
  };
  const nextPresets = { ...customFilterPresets, [key]: candidateEntry };
  const serialized = JSON.stringify(nextPresets);
  if (serialized.length > 9500) {
    if (typeof showToast === 'function') showToast('Template storage limit reached. Delete an unused template first.');
    return;
  }
  customFilterPresets = nextPresets;
  if (typeof persistSetting === 'function') persistSetting('custom_presets', serialized);
  toggleCustomPresetForm(false);
  syncPresetSelect(key);
  if (typeof showToast === 'function') showToast(`Saved preset template "${cleanName}".`);
}

function deleteActiveCustomPreset() {
  const sel = document.getElementById('filter-preset-select');
  const key = sel?.value || '';
  if (!key || !customFilterPresets[key]) return;
  const removedLabel = customFilterPresets[key].label;
  const nextPresets = { ...customFilterPresets };
  delete nextPresets[key];
  customFilterPresets = nextPresets;
  if (typeof persistSetting === 'function') persistSetting('custom_presets', JSON.stringify(customFilterPresets));
  toggleCustomPresetForm(false);
  syncPresetSelect();
  if (typeof showToast === 'function') showToast(`Deleted template "${removedLabel}".`);
}

function syncPresetSelect(preferredKey = '') {
  renderPresetSelectOptions();
  const sel = document.getElementById('filter-preset-select');
  const delBtn = document.getElementById('btn-delete-preset');
  if (!sel) return;
  let matchedKey = '';
  if (preferredKey && customFilterPresets[preferredKey] && presetMatchesCurrentState(customFilterPresets[preferredKey])) {
    matchedKey = preferredKey;
  } else {
    const customMatch = Object.entries(customFilterPresets).find(([, p]) => presetMatchesCurrentState(p));
    if (customMatch) {
      matchedKey = customMatch[0];
    } else {
      const builtInMatch = Object.entries(QUICK_FILTER_PRESETS).find(([, p]) => presetMatchesCurrentState(p));
      if (builtInMatch) matchedKey = builtInMatch[0];
    }
  }
  sel.value = matchedKey;
  sel.classList?.toggle?.('is-filtered', Boolean(matchedKey));
  if (delBtn) delBtn.hidden = !(matchedKey && Boolean(customFilterPresets[matchedKey]));
}

const CHIP_CAT_VA_RE = /\b(virtual assistant|administrative assistant|executive assistant|remote assistant|customer support|customer service|chat support|email support|technical support|tech support|technical writer|data entry|data encoder|cyberbacker)\b/;
const CHIP_CAT_QA_RE = /\b(qa|quality assurance|software test|tester|test automation|automation test|sdet|software development engineer in test|test analyst|test engineer|quality engineer)\b/;
const CHIP_CAT_SEC_RE = /\b(cybersecurity|cyber security|security engineer|security analyst|soc analyst|penetration test|information security|application security|product security|devsecops|iam engineer|it auditor)\b/;
const CHIP_CAT_IT_RE = /\b(it support|helpdesk|help desk|service desk|desktop support|systems administrator|system administrator|sysadmin|systems engineer|it engineer|network engineer|network administrator|noc engineer|database administrator|dba|it specialist|it operations|application support|software support|product support|implementation engineer|devops|cloud engineer|cloud architect|aws engineer|azure engineer|sre|site reliability|platform engineer|infrastructure engineer|build engineer|release engineer|salesforce administrator|servicenow administrator|crm administrator)\b/;
const CHIP_CAT_DATA_RE = /\b(data analyst|data analytics|analytics analyst|reporting analyst|business intelligence|bi analyst|bi developer|power bi|tableau|data scientist|data science|data engineer|data engineering|analytics engineer|etl|data warehouse|machine learning|ml engineer|mlops|business analyst|systems analyst|system analyst|product analyst|operations analyst|gis analyst)\b/;

function inferJobCategoryForChip(job) {
  if (!job || typeof job !== 'object') return 'Web/Software Dev';
  const cat = String(job.role_category || '');
  const chipKey = `${cat}\0${job.title || ''}`;
  if (job._chipCatKey === chipKey && job._chipCatVal) {
    return job._chipCatVal;
  }
  let result = 'Web/Software Dev';
  if (cat === 'Video Editor') {
    result = 'Video Editor';
  } else {
    const title = ` ${String(job.title || '').toLowerCase().replace(/[-/.,]/g, ' ')} `;
    if (cat === 'Virtual Assistant' || CHIP_CAT_VA_RE.test(title)) {
      result = 'Virtual Assistant';
    } else if (CHIP_CAT_QA_RE.test(title)) {
      result = 'QA / Testing';
    } else if (CHIP_CAT_SEC_RE.test(title)) {
      result = 'Cybersecurity';
    } else if (CHIP_CAT_IT_RE.test(title)) {
      result = 'IT / Cloud / Infrastructure';
    } else if (cat === 'Data/AI/ML' || CHIP_CAT_DATA_RE.test(title)) {
      result = 'Data/AI/ML';
    }
  }
  job._chipCatKey = chipKey;
  job._chipCatVal = result;
  return result;
}

function updateCategoryChipCounts(jobs) {
  const chips = document.querySelectorAll('#role-group .filter-chip');
  if (!chips || !chips.length) return;
  const counts = {};
  const totalCount = feedHasMore ? Math.max(feedTotalMatches || 0, jobs.length) : jobs.length;
  if (currentRole === 'All' && currentViewMode !== 'va') {
    counts['All'] = totalCount;
    for (const job of jobs) {
      const cat = inferJobCategoryForChip(job);
      counts[cat] = (counts[cat] || 0) + 1;
    }
  } else {
    const activeFamily = roleFamily(currentViewMode === 'va' ? 'Virtual Assistant' : currentRole);
    counts[activeFamily] = totalCount;
  }
  chips.forEach(chip => {
    const val = chip.dataset.val;
    if (!chip.dataset.baseLabel) chip.dataset.baseLabel = chip.textContent.trim();
    const baseLabel = chip.dataset.baseLabel;
    const count = counts[val];
    chip.innerHTML = typeof count === 'number'
      ? `${escapeHtml(baseLabel)} <span class="chip-count">${count}</span>`
      : escapeHtml(baseLabel);
  });
}

function toggleBulkSelectMode(forceState) {
  bulkSelectMode = typeof forceState === 'boolean' ? forceState : !bulkSelectMode;
  if (!bulkSelectMode && typeof selectedJobIds !== 'undefined') {
    selectedJobIds.clear();
  }
  renderJobs({ preserveWindow: true });
}

function toggleJobSelection(jobId, checked) {
  if (checked) selectedJobIds.add(jobId);
  else selectedJobIds.delete(jobId);
  const idx = jobsList.findIndex(j => j.id === jobId);
  const card = idx >= 0 ? document.getElementById(`job-card-${idx}`) : null;
  if (card) card.classList.toggle('is-bulk-selected', checked);
  syncBulkSelectionBar();
}

function selectAllVisibleJobs() {
  if (!bulkSelectMode) bulkSelectMode = true;
  const allSelected = jobsList.length > 0 && jobsList.every(j => selectedJobIds.has(j.id));
  if (allSelected) {
    selectedJobIds.clear();
  } else {
    jobsList.forEach(j => selectedJobIds.add(j.id));
  }
  renderJobs({ preserveWindow: true });
}

function syncBulkSelectionBar() {
  const bar = document.getElementById('bulk-action-bar');
  const countEl = document.getElementById('bulk-selected-count');
  const btn = document.getElementById('btn-toggle-bulk-mode');
  const show = bulkSelectMode && currentStatus !== 'gmail';
  if (bar) bar.hidden = !show;
  if (countEl) countEl.textContent = `${selectedJobIds.size} selected`;
  if (btn) {
    btn.classList.toggle('active', bulkSelectMode);
    btn.setAttribute('aria-pressed', String(bulkSelectMode));
  }
}

async function bulkUpdateSelectedStatus(newStatus) {
  const ids = [...selectedJobIds];
  if (!ids.length) {
    showToast('Select at least one job first.');
    return;
  }
  for (const id of ids) {
    await updateJobStatus(id, newStatus);
  }
  selectedJobIds.clear();
  bulkSelectMode = false;
  syncBulkSelectionBar();
  showToast(`${ids.length} job${ids.length === 1 ? '' : 's'} moved to ${newStatus === 'saved' ? 'Saved' : 'Archived'}.`);
}

function toggleSplitViewMode(forceState) {
  splitViewMode = typeof forceState === 'boolean' ? forceState : !splitViewMode;
  localStorage.setItem('job_accel_split_view', splitViewMode ? '1' : '0');
  syncWorkspaceModesUI();
  renderInspectorPane();
}

function syncWorkspaceModesUI() {
  const workspace = document.getElementById('feed-workspace');
  const pane = document.getElementById('job-inspector-pane');
  const splitBtn = document.getElementById('btn-toggle-split-view');
  const activeSplit = splitViewMode && currentStatus !== 'gmail' && jobsList.length > 0;
  if (workspace) workspace.classList.toggle('is-split-view', activeSplit);
  if (pane) pane.hidden = !activeSplit;
  if (splitBtn) {
    splitBtn.classList.toggle('active', splitViewMode);
    splitBtn.setAttribute('aria-pressed', String(splitViewMode));
  }
  syncBulkSelectionBar();
}

function renderInspectorPane() {
  const pane = document.getElementById('job-inspector-pane');
  if (!pane) return;
  if (!splitViewMode || currentStatus === 'gmail' || jobsList.length === 0) {
    pane.hidden = true;
    pane.innerHTML = '';
    return;
  }
  const job = jobsList[selectedIndex] || jobsList[0];
  if (!job) return;
  pane.hidden = false;
  const skillsMatch = getSkillsMatch(job);
  const rawSources = Array.isArray(job.sources) && job.sources.length > 0
    ? job.sources
    : [{ platform: job.platform, url: job.job_url }];
  const desc = job.description ? escapeHtml(job.description).replace(/\n/g, '<br>') : '<span class="inspector-no-desc">No description preview stored from this board. Use the link above to view the full job post.</span>';
  pane.innerHTML = `
    <div class="inspector-header">
      <div class="inspector-title-group">
        <span class="inspector-eyebrow">Selected job preview</span>
        <h3 class="inspector-title">${escapeHtml(job.title)}</h3>
        <div class="inspector-company">${escapeHtml(job.company)} &middot; ${escapeHtml(job.location || 'Remote / Philippines')}</div>
      </div>
      <button type="button" class="btn-close-modal" onclick="toggleSplitViewMode(false)" aria-label="Close preview pane" title="Close split preview">&times;</button>
    </div>
    <div class="inspector-badges">
      <span class="badge-level">${escapeHtml(job.experience_level || 'Unspecified')}</span>
      ${(job.salary && job.salary.toLowerCase() !== 'nan' && job.salary !== 'None') ? `<span class="job-salary-tag">${escapeHtml(job.salary)}</span>` : ''}
      ${skillsMatch.count > 0 ? `<span class="job-skills-matched">Match: ${escapeHtml(skillsMatch.matched.join(', '))}</span>` : ''}
    </div>
    <div class="inspector-sources">
      ${rawSources.map(s => `<a href="${escapeHtml(safeJobUrl(s.url || job.job_url))}" target="_blank" rel="noopener noreferrer" class="badge-platform badge-source-link">${escapeHtml(s.platform || job.platform)} ↗</a>`).join('')}
    </div>
    <div class="inspector-actions">
      <a href="${escapeHtml(safeJobUrl(job.job_url))}" target="_blank" rel="noopener noreferrer" class="btn-card-apply" onclick="handleApplyClick(event, ${job.id})">Open &amp; Apply ↗</a>
      <button type="button" class="btn-subtle" onclick="updateJobStatus(${job.id}, 'saved')">Save</button>
      <button type="button" class="btn-subtle" onclick="updateJobStatus(${job.id}, 'ignored')">Archive</button>
    </div>
    <div class="inspector-body">${desc}</div>
  `;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJobUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '#';
  } catch (_) {
    return '#';
  }
}

// --------------------------------------------------------------------------
// TELEMETRY & SYNC LOGS MODAL ENGINE
// --------------------------------------------------------------------------
const MONITORED_BOARDS = [
  { key: 'SmartRecruiters', label: 'SmartRecruiters', domain: 'api.smartrecruiters.com', type: 'Employer API' },
  { key: 'Greenhouse', label: 'Greenhouse Direct', domain: 'boards-api.greenhouse.io', type: 'Employer API (PH/Remote)' },
  { key: 'Ashby', label: 'Ashby Direct', domain: 'api.ashbyhq.com', type: 'Global Remote ATS' },
  { key: 'Workable', label: 'Workable PH Direct', domain: 'apply.workable.com', type: 'PH Employer ATS' },
  { key: 'Talent.com PH', label: 'Talent.com PH', domain: 'ph.talent.com', type: 'PH Job Aggregator' },
  ...['OnlineJobs.ph', 'Indeed', 'JobStreet'].map(source => ({key: `${source} (Video Editor)`, label: `${source} - Video Editor`, domain: source, type: 'Basic CapCut / 7 days'})),
  { key: 'JobStreet', label: 'JobStreet PH', domain: 'jobstreet.com.ph', type: 'HTML/Live' },
  { key: 'OnlineJobs.ph', label: 'OnlineJobs.ph', domain: 'onlinejobs.ph', type: 'Direct Client PH' },
  { key: 'Indeed', label: 'Indeed PH', domain: 'ph.indeed.com', type: 'Live Feed' },
  { key: 'LinkedIn', label: 'LinkedIn PH', domain: 'linkedin.com/jobs', type: 'Guest Feed' },
  { key: 'Glassdoor', label: 'Glassdoor', domain: 'glassdoor.com', type: 'Feed/Direct' },
  { key: 'Kalibrr', label: 'Kalibrr PH', domain: 'kalibrr.com', type: 'Direct Portal' },
  { key: 'Bossjob', label: 'Bossjob PH', domain: 'bossjob.ph', type: 'Chat/Direct' },
  { key: 'Remotive', label: 'Remotive', domain: 'remotive.com/api', type: 'Verified API' },
  { key: 'Himalayas', label: 'Himalayas Remote', domain: 'himalayas.app/api', type: 'JSON API' },
  { key: 'Remote OK', label: 'Remote OK', domain: 'remoteok.com/api', type: 'JSON API' },
  { key: 'We Work Remotely', label: 'We Work Remotely', domain: 'weworkremotely.com', type: 'RSS/Atom' },
  { key: 'Arc', label: 'Arc Dev', domain: 'arc.dev', type: 'Global Remote' },
  { key: 'Jobicy', label: 'Jobicy', domain: 'jobicy.com/api', type: 'Remote jobs API' },
  { key: 'Wellfound', label: 'Wellfound', domain: 'wellfound.com', type: 'Tech Startups' },
  { key: 'Foundit.ph', label: 'Foundit PH', domain: 'foundit.com.ph', type: 'PH Job Portal' },
  { key: 'VirtualStaff.ph', label: 'VirtualStaff.ph', domain: 'virtualstaff.ph', type: 'Direct Client PH' },
  { key: 'Jobgether', label: 'Jobgether PH', domain: 'jobgether.com', type: 'PH Remote Feed' },
  { key: 'PhilJobNet', label: 'PhilJobNet DOLE', domain: 'philjobnet.gov.ph', type: 'Gov PH Portal' },
  { key: 'Working Nomads', label: 'Working Nomads', domain: 'workingnomads.com', type: 'Global Remote API' },
  { key: 'DailyRemote', label: 'DailyRemote', domain: 'dailyremote.com', type: 'Worldwide Remote' },
  { key: 'Real Work From Anywhere', label: 'Real Work From Anywhere', domain: 'realworkfromanywhere.com', type: '100% Worldwide' },
  { key: 'Y Combinator', label: 'Y Combinator', domain: 'workatastartup.com', type: 'YC Startup Remote' },
  { key: 'Web3.career', label: 'Web3.career', domain: 'web3.career', type: 'Global Remote Tech' },
  { key: 'Reddit', label: 'Reddit Direct [Hiring]', domain: 'reddit.com', type: 'Direct Client Feed' },
  { key: 'Hacker News', label: 'HN Who is Hiring', domain: 'news.ycombinator.com', type: 'Direct Founder Feed' },
  { key: 'VueJobs', label: 'VueJobs', domain: 'vuejobs.com', type: 'Frontend & Vue Feed' },
  { key: 'LaraJobs', label: 'LaraJobs', domain: 'larajobs.com', type: 'Laravel & PHP Feed' },
  { key: 'Facebook', label: 'Facebook Groups', domain: 'facebook.com', type: 'Joined FB Job Groups' }
];

let telemetryTimer = null;
let telemetryRequest = null;
let telemetryPollGeneration = 0;
let telemetryDataGeneration = 0;

function toggleSyncLogModal(forceOpen) {
  const activitySec = document.getElementById('sync-activity');
  if (!activitySec) return;
  const isHidden = activitySec.style.display === 'none' || !activitySec.style.display;
  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : isHidden;
  activitySec.style.display = shouldOpen ? 'flex' : 'none';
  if (shouldOpen) {
    if (activitySec.classList.contains('is-collapsed')) {
      toggleTelemetryCollapse(false);
    }
    fetchSyncTelemetry();
  }
}

function startTelemetryPolling() {
  clearTimeout(telemetryTimer);
  telemetryTimer = null;
  const generation = ++telemetryPollGeneration;
  if (currentUserRole !== 'admin' || document.visibilityState === 'hidden') return;
  fetchSyncTelemetry().then(data => {
    if (generation !== telemetryPollGeneration) return;
    if (data) checkSyncCompletion(data);
    if (currentUserRole && document.visibilityState !== 'hidden') {
      telemetryTimer = setTimeout(startTelemetryPolling, data?.is_syncing || syncCompletionPending ? 5000 : 60000);
    }
  });
}

async function fetchSyncTelemetry() {
  if (currentUserRole !== 'admin') return;
  if (telemetryRequest) return telemetryRequest;
  const token = currentSessionToken;
  const generation = telemetryDataGeneration;
  telemetryRequest = (async () => {
    const hint = document.getElementById('telemetry-update-status');
    try {
      const res = await fetch('/api/sync/status', { signal: AbortSignal.timeout(10000) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not read sync status');
      if (token !== currentSessionToken || generation !== telemetryDataGeneration) return;
      renderTelemetry(data);
      if (hint) hint.textContent = `Updated ${new Date().toLocaleTimeString()} · Refreshes every ${data.is_syncing ? '5' : '60'} seconds`;
      return data;
    } catch (err) {
      if (token === currentSessionToken && generation === telemetryDataGeneration && hint) hint.textContent = `Live updates unavailable: ${err.message}. Retrying automatically.`;
    } finally {
      if (generation === telemetryDataGeneration) telemetryRequest = null;
    }
  })();
  return telemetryRequest;
}

function renderTelemetry(data) {
  if (!data) return;
  const progress = data.progress || data.last_result?.progress;
  const runTotals = data.run_totals?.request_id === data.local_request?.id ? data.run_totals : null;
  const waiting = data.is_syncing && progress?.has_more && progress.can_continue === false && progress.next_run_at > Date.now() / 1000;
  const retryTime = timestamp => new Date(timestamp * 1000).toLocaleTimeString();
  const scheduleTime = timestamp => new Date(timestamp * 1000).toLocaleString(undefined, {
    timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  }) + ' Manila';

  // 1. Status overview bar
  const syncStateEl = document.getElementById('telemetry-sync-state');
  if (syncStateEl) {
    syncStateEl.textContent = data.awaiting_checkpoint ? '0 searches saved · New cycle accepted'
      : progress ? `${progress.completed_searches}/${progress.total_searches} searches saved` : 'No saved search progress';
    if (waiting) {
      const seconds = Math.max(1, Math.ceil(progress.next_run_at - Date.now() / 1000));
      syncStateEl.textContent += ` · Waiting for retry at ${retryTime(progress.next_run_at)} (in ${Math.ceil(seconds / 60)} min) · Resumes automatically`;
    } else if (data.is_syncing) {
      syncStateEl.textContent += ' · Syncing';
    } else if (data.local_request?.status === 'interrupted') {
      syncStateEl.textContent += ' · Interrupted · Saved progress will resume when the worker reconnects';
    } else if (progress?.unfinished || progress?.has_more || data.last_result?.status === 'partial') {
      syncStateEl.textContent += ' · Finished (Partial) · Sync now starts a fresh cycle';
    } else if (data.last_result?.status === 'ok') {
      syncStateEl.textContent += ' · Complete';
    } else {
      syncStateEl.textContent += ' · Idle';
    }
    if (data.schedule?.paused) {
      syncStateEl.textContent += ' · Auto-sync paused';
    } else if (data.schedule?.next_check_at) {
      syncStateEl.textContent += ` · Next scheduled check ${scheduleTime(data.schedule.next_check_at)}`;
    }
    if (['queued', 'running'].includes(data.local_request?.status)) {
      syncStateEl.textContent += data.local_request.status === 'running' ? ' · Running on this PC' : ' · Queued on this PC';
    } else if (data.local_worker) {
      syncStateEl.textContent += data.local_worker.presence_mode === 'last_seen'
        ? (data.local_worker.last_seen_at ? ` · PC last seen ${retryTime(data.local_worker.last_seen_at)}` : ' · PC checked when Sync starts')
        : (data.local_worker.online ? ' · Local worker online' : ' · Local worker offline');
    }
    if (data.cloud_run?.status === 'waiting') {
      syncStateEl.textContent += ` · Cloud retry ${new Date(data.cloud_run.next_at * 1000).toLocaleTimeString()}`;
    } else if (data.execution?.status === 'queued') {
      syncStateEl.textContent += ' · Waiting for PC acknowledgment; cloud fallback pending';
    } else if (data.cloud_run?.status === 'queued') {
      syncStateEl.textContent += ' · Queued in cloud';
    } else if (data.cloud_run?.status === 'stalled') {
      syncStateEl.textContent += ' · Cloud stalled - click Sync to resume';
    } else if (data.cloud_run?.status === 'partial' && !data.is_syncing) {
      syncStateEl.textContent += ' · Cycle finished (Partial)';
    }
    if (runTotals) syncStateEl.textContent += ` · ${runTotals.total_fetched || 0} fetched · ${runTotals.sent || 0} uploaded · ${runTotals.added || 0} new`;
    if (data.local_worker?.online && data.local_worker.heartbeat_at) syncStateEl.textContent += ` · Worker heartbeat ${retryTime(data.local_worker.heartbeat_at)}`;
    syncStateEl.style.color = data.is_syncing ? 'var(--accent-blue)' : '#3fb950';
  }
  const syncText = document.getElementById('sync-text');
  if (syncText) syncText.textContent = data.is_syncing ? 'Syncing...' : 'Sync now';
  const resumeButton = document.getElementById('resume-sync-btn');
  if (resumeButton) {
    resumeButton.hidden = data.is_syncing || !(progress?.unfinished || progress?.has_more);
    const deferred = progress?.deferred_boards || [];
    resumeButton.disabled = !progress?.has_more && deferred.length > 0 && deferred.every(board => board.retry_at > Date.now() / 1000);
    resumeButton.title = resumeButton.disabled ? `Deferred sources become eligible after ${retryTime(Math.min(...deferred.map(board => board.retry_at)))}` : 'Continue unfinished searches without restarting completed sources';
  }
  const syncButton = document.getElementById('sync-btn');
  if (syncButton?.classList) syncButton.classList.toggle('is-running', Boolean(data.is_syncing));

  // 2. Media Player Controls Update (Restart, Resume/Play, Pause, Stop)
  const isSyncing = Boolean(data.is_syncing);
  const isPaused = data.local_request?.status === 'paused' || data.cloud_run?.status === 'paused';
  const hasUnfinished = Boolean(progress?.unfinished || progress?.has_more);

  const btnRestart = document.getElementById('btn-sync-restart');
  const btnPlay = document.getElementById('btn-sync-play');
  const btnPause = document.getElementById('btn-sync-pause');
  const btnStop = document.getElementById('btn-sync-stop');
  const playTxt = document.getElementById('play-text');

  if (btnPlay) {
    if (isSyncing) {
      if (playTxt) playTxt.textContent = 'Syncing...';
      btnPlay.classList.add('is-running');
      btnPlay.classList.remove('is-highlighted');
      btnPlay.disabled = true;
    } else if (isPaused || hasUnfinished) {
      if (playTxt) playTxt.textContent = 'Resume';
      btnPlay.classList.remove('is-running');
      btnPlay.classList.add('is-highlighted');
      btnPlay.disabled = false;
    } else {
      if (playTxt) playTxt.textContent = 'Resume';
      btnPlay.classList.remove('is-running', 'is-highlighted');
      btnPlay.disabled = false;
    }
  }

  if (btnPause) {
    if (isSyncing) {
      btnPause.disabled = false;
      btnPause.classList.remove('is-active');
    } else if (isPaused) {
      btnPause.disabled = true;
      btnPause.classList.add('is-active');
    } else {
      btnPause.disabled = true;
      btnPause.classList.remove('is-active');
    }
  }

  if (btnStop) {
    btnStop.disabled = !isSyncing && !isPaused;
  }

  if (btnRestart) {
    btnRestart.disabled = false;
  }

  // 3. Progress Banner & Track Update
  const banner = document.getElementById('sync-progress-banner');
  if (banner) {
    const showBanner = isSyncing || isPaused || (progress && (progress.total_searches > 0 || progress.completed_searches > 0));
    banner.style.display = showBanner ? 'block' : 'none';

    if (showBanner) {
      const totalS = progress?.total_searches || 0;
      const compS = progress?.completed_searches || 0;
      const pct = totalS > 0 ? Math.min(100, Math.round((compS / totalS) * 100)) : (isSyncing ? 15 : 0);

      const fillEl = document.getElementById('progress-fill');
      const pctEl = document.getElementById('progress-pct-badge');
      const searchesEl = document.getElementById('progress-searches-pill');
      const addedEl = document.getElementById('progress-added-pill');
      const stateBadge = document.getElementById('progress-state-badge');
      const pulseDot = document.getElementById('progress-pulse-indicator');
      const headline = document.getElementById('progress-headline');

      if (fillEl) {
        fillEl.style.width = pct + '%';
        fillEl.className = 'progress-fill' + (isPaused ? ' paused' : '');
      }
      if (pctEl) pctEl.textContent = pct + '%';
      if (searchesEl) searchesEl.textContent = `${compS} / ${totalS} searches`;
      if (addedEl) addedEl.textContent = `+${runTotals?.added || 0} new jobs`;

      if (stateBadge && pulseDot && headline) {
        if (isSyncing) {
          stateBadge.textContent = 'SYNCING';
          stateBadge.className = 'progress-state-badge';
          pulseDot.className = 'pulse-indicator';
          headline.textContent = `Scraping across ${data.total_boards || 14} source streams (${compS}/${totalS} searches)...`;
        } else if (isPaused) {
          stateBadge.textContent = 'PAUSED';
          stateBadge.className = 'progress-state-badge paused';
          pulseDot.className = 'pulse-indicator paused';
          headline.textContent = `Scraper paused at ${pct}%. Click Resume to continue.`;
        } else if (progress && !progress.has_more && !progress.unfinished) {
          stateBadge.textContent = 'COMPLETED';
          stateBadge.className = 'progress-state-badge completed';
          pulseDot.className = 'pulse-indicator completed';
          headline.textContent = progress.coverage_issues?.length
            ? `Searches finished with limited coverage on ${progress.coverage_issues.length} source(s). See source details below.`
            : `All ${totalS} matrix searches completed successfully!`;
          if (progress.coverage_issues?.length) {
            stateBadge.textContent = 'PARTIAL COVERAGE';
            stateBadge.className = 'progress-state-badge paused';
          }
        } else {
          stateBadge.textContent = 'READY';
          stateBadge.className = 'progress-state-badge';
          pulseDot.className = 'pulse-indicator';
          headline.textContent = `Scraper ready · ${compS}/${totalS} searches recorded`;
        }
      }
    }
  }

  const dbJobsEl = document.getElementById('telemetry-total-db-jobs');
  if (dbJobsEl) {
    const total = currentStats.total || ((currentStats.new || 0) + (currentStats.saved || 0) + (currentStats.applied || 0) + (currentStats.ignored || 0));
    dbJobsEl.textContent = total ? `${total} listings` : `${jobsList.length} loaded`;
  }

  const activeBoardsEl = document.getElementById('telemetry-active-boards');
  if (activeBoardsEl) {
    activeBoardsEl.textContent = `${data.total_boards || MONITORED_BOARDS.length} connected job sites`;
  }

  const lastRunEl = document.getElementById('telemetry-last-run-time');
  if (lastRunEl) {
    if (data.last_sync_time && data.last_sync_time > 0) {
      const d = new Date(data.last_sync_time * 1000);
      lastRunEl.textContent = d.toLocaleTimeString();
    } else {
      lastRunEl.textContent = 'Not recorded yet';
    }
  }

  // 2. Render boards grid
  const grid = document.getElementById('telemetry-boards-grid');
  if (grid) {
    const telem = data.telemetry || {};
    const platformCounts = data.execution?.totals?.platforms || runTotals?.platforms || data.last_result?.platforms || data.platforms || {};

    grid.innerHTML = MONITORED_BOARDS.map(b => {
      const boardInfo = telem[b.key] || telem[b.label] || {};
      const boardProgress = progress?.boards?.[b.key] || progress?.boards?.[b.label] || {};
      const reportedError = boardInfo.error || boardProgress.last_error || '';
      // Older workers stored coverage warnings in the error field.
      const legacyWarning = /^(Coverage limited:|Some source publication dates)/i.test(reportedError);
      const boardError = legacyWarning ? '' : reportedError;
      const coverageWarning = boardInfo.coverage_warning || boardProgress.coverage_warning || (legacyWarning ? reportedError : '');
      const needsSetup = boardError.startsWith('Configuration required:');
      const verification = /cloudflare|captcha|requires verification/i.test(boardError);
      const accessBlocked = verification || /\b(403|404|407|410)\b|forbidden/i.test(boardError);
      const count = platformCounts[b.key] !== undefined ? platformCounts[b.key] : (boardInfo.count || 0);
      const isRunning = data.is_syncing;

      let badgeClass = 'status-idle';
      let badgeLabel = 'READY';
      if (isRunning && boardInfo.status === 'fetching') {
        badgeClass = 'status-running';
        badgeLabel = 'SCANNING';
      } else if (boardError || (boardInfo.status === 'error' && !legacyWarning)) {
        badgeClass = 'status-error';
        badgeLabel = needsSetup ? 'SETUP REQUIRED' : verification ? 'VERIFY ACCESS' : accessBlocked ? 'BLOCKED' : 'RETRY LATER';
      } else if (coverageWarning) {
        badgeClass = 'status-limited';
        badgeLabel = 'LIMITED COVERAGE';
      } else if (boardInfo.status === 'complete') {
        badgeClass = 'status-success';
        badgeLabel = 'DONE';
      } else if (count > 0 || boardInfo.status === 'active') {
        badgeClass = 'status-success';
        badgeLabel = `${count} JOBS`;
      } else if (boardInfo.status === 'cooldown') {
        const isFeed = b.type && (b.type.includes('API') || b.type.includes('Feed') || b.type.includes('RSS'));
        badgeClass = isFeed ? 'status-synced' : 'status-idle';
        badgeLabel = isFeed ? 'SYNCED' : 'STANDBY';
      }
      const retryAt = boardProgress.blocked_until || boardProgress.next_at;
      const nextRetry = needsSetup ? 'Configure this source before syncing'
        : boardError ? `${retryAt > Date.now() / 1000 ? `Retry allowed after ${scheduleTime(retryAt)}` : 'Retry cooldown cleared'}${verification ? ' · Browser verification may be needed' : accessBlocked ? ' · Access may remain blocked after cooldown' : ''}` : '';
      const detail = boardError ? `${boardError} · ${nextRetry}` : coverageWarning;
      const yieldCounts = Object.values(boardProgress.yield_counts || {});
      const newJobs = yieldCounts.reduce((total, counts) => total + counts.new, 0);

      return `
        <div class="telemetry-board-card">
          <div class="board-header-row">
            <span class="board-name" title="${escapeHtml(b.domain)}">${escapeHtml(b.label)}</span>
            <span class="board-status-badge ${badgeClass}" title="${escapeHtml(boardError || coverageWarning)}">${badgeLabel}</span>
          </div>
          <div class="board-meta-row">
            <span>${escapeHtml(b.type)}${boardInfo.route ? ` · ${escapeHtml(boardInfo.route)}${boardInfo.connection_retries ? ' (fallback)' : ''}` : ''}</span>
            <span class="board-count-pill">${count} fetched${yieldCounts.length ? ` · ${newJobs} new in checkpoint` : ''}</span>
          </div>
          ${detail ? `<div class="board-error" role="status">${escapeHtml(detail)}</div>` : ''}
        </div>
      `;
    }).join('');
  }

  // 3. Render terminal logs
  const stream = document.getElementById('telemetry-log-stream');
  if (stream) {
    const logs = data.logs || [];
    if (logs.length === 0) {
      stream.textContent = `[${new Date().toLocaleTimeString()}] Ready. Start a sync to search connected job sites.`;
    } else {
      stream.textContent = logs.join('\n');
    }

    const autoscroll = document.getElementById('telemetry-autoscroll');
    if (!autoscroll || autoscroll.checked) {
      stream.scrollTop = stream.scrollHeight;
    }
  }
}

function copySyncLogs() {
  const stream = document.getElementById('telemetry-log-stream');
  if (!stream) return;
  const text = stream.textContent || '';
  navigator.clipboard.writeText(text).then(() => {
    showToast('Telemetry logs copied to clipboard.');
  }).catch(() => {
    showToast('Failed to copy logs to clipboard.');
  });
}

function toggleTelemetryCollapse(forceState) {
  const activitySec = document.getElementById('sync-activity');
  const label = document.getElementById('telemetry-toggle-text');
  if (!activitySec) return;

  const isCurrentlyCollapsed = activitySec.classList.contains('is-collapsed');
  const willCollapse = typeof forceState === 'boolean' ? forceState : !isCurrentlyCollapsed;

  activitySec.classList.toggle('is-collapsed', willCollapse);
  if (label) label.textContent = willCollapse ? 'Expand' : 'Minimize';

  try {
    localStorage.setItem('job_accel_telemetry_collapsed', willCollapse ? '1' : '0');
  } catch (e) {}
}

// --------------------------------------------------------------------------
// VIRTUAL ASSISTANT & REMOTE FREELANCE HUB
// --------------------------------------------------------------------------
function toggleVaHub() {
  setRole('Virtual Assistant');
}

function switchToVAMode(elem) {
  setRole('Virtual Assistant');
}

function switchToTechMode(targetStatus = 'new') {
  const tab = document.querySelector(`.status-nav [data-val="${targetStatus}"]`);
  setStatus(targetStatus, tab);
}

function filterRemoteVAJobs() {
  setRole('Virtual Assistant');
}

// --------------------------------------------------------------------------
// AUTOMATED DAILY EMAIL DIGEST
// --------------------------------------------------------------------------
async function triggerEmailDigest() {
  if (currentUserRole !== 'admin') {
    showToast('🔒 Daily email digest is reserved for Admin.');
    return;
  }
  const btn = document.getElementById('btn-daily-digest');
  if (btn) btn.disabled = true;
  showToast('Queuing the last-24-hour Gmail scan and daily digest...');
  try {
    const res = await fetch('/api/notify/daily', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || 'Digest could not be queued.');
    showToast(data.status === 'already_sent' ? 'Today’s digest was already sent.' : 'Cloud Gmail scan and digest queued. Check Gmail Hub for scan status.');
  } catch (err) {
    showToast(`Digest error: ${err.message}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}


// --------------------------------------------------------------------------
// CENTRALIZED SETTINGS & CONFIGURATION HUB
// --------------------------------------------------------------------------

function toggleSettingsModal() {
  const modal = document.getElementById('settings-modal');
  if (!modal) return;
  const isHidden = modal.style.display === 'none';
  modal.style.display = isHidden ? 'flex' : 'none';
  if (isHidden) {
    const setStack = document.getElementById('settings-stack-count');
    if (setStack) {
      const active = typeof getActiveSkills === 'function' ? getActiveSkills() : [];
      setStack.textContent = `${active.length} Active`;
    }
    loadPortfolioViews(false);
  }
}

function handleSettingsOverlayClick(event) {
  if (event.target === document.getElementById('settings-modal')) {
    toggleSettingsModal();
  }
}

// --------------------------------------------------------------------------
// IN-APP PORTFOLIO TRAFFIC & LIVE VIEWS MONITOR
// --------------------------------------------------------------------------

function togglePortfolioViewsModal() {
  const modal = document.getElementById('portfolio-views-modal');
  if (!modal) return;
  const isHidden = modal.style.display === 'none';
  modal.style.display = isHidden ? 'flex' : 'none';
  if (isHidden) {
    loadPortfolioViews(false);
  }
}

function handlePortfolioViewsOverlayClick(event) {
  if (event.target === document.getElementById('portfolio-views-modal')) {
    togglePortfolioViewsModal();
  }
}

async function loadPortfolioViews(forceRefresh = false) {
  const btn = document.getElementById('btn-refresh-portfolio-views');
  const btnTxt = document.getElementById('btn-refresh-portfolio-views-text');
  const listEl = document.getElementById('portfolio-days-list');
  if (forceRefresh) {
    if (btn) btn.disabled = true;
    if (btnTxt) btnTxt.textContent = 'Refreshing...';
  }
  try {
    const res = await resilientFetchWithRetry(forceRefresh ? '/api/portfolio/views?refresh=1' : '/api/portfolio/views');
    const data = await res.json();
    if (!res.ok || data.status !== 'ok') {
      throw new Error(data.error || 'Could not load portfolio views');
    }

    const total = Number(data.total || 0);
    const monthly = Number(data.monthly || 0);
    const todayVal = Number(data.today || 0);
    const todayDay = data.today_day || '';
    const peak = data.peak || { day: '', value: 0 };
    const days = Array.isArray(data.days) ? data.days : [];

    const navBadge = document.getElementById('portfolio-views-badge');
    if (navBadge) navBadge.textContent = String(total);

    const telemBtn = document.getElementById('telemetry-portfolio-views-btn');
    if (telemBtn) telemBtn.textContent = `${total} total · ${monthly}/30d`;

    const modalBadge = document.getElementById('portfolio-modal-badge');
    if (modalBadge) modalBadge.textContent = `${total} Total Views`;

    const setBadge = document.getElementById('settings-portfolio-badge');
    if (setBadge) setBadge.textContent = `${total} views (${monthly}/30d)`;

    const elTotal = document.getElementById('pv-stat-total');
    if (elTotal) elTotal.textContent = total.toLocaleString();

    const elMonthly = document.getElementById('pv-stat-monthly');
    if (elMonthly) elMonthly.textContent = monthly.toLocaleString();

    const elToday = document.getElementById('pv-stat-today');
    if (elToday) elToday.textContent = todayVal.toLocaleString();
    const elTodayLabel = document.getElementById('pv-stat-today-label');
    if (elTodayLabel) elTodayLabel.textContent = todayDay ? `Latest (${todayDay.slice(5)})` : 'Latest Day';

    const elPeak = document.getElementById('pv-stat-peak');
    if (elPeak) elPeak.textContent = Number(peak.value || 0).toLocaleString();
    const elPeakLabel = document.getElementById('pv-stat-peak-label');
    if (elPeakLabel) elPeakLabel.textContent = peak.day ? `Peak (${String(peak.day).slice(5)})` : 'Peak Day';

    const summaryEl = document.getElementById('pv-days-summary');
    if (summaryEl) summaryEl.textContent = `${days.length} recorded days`;

    const updatedEl = document.getElementById('portfolio-views-updated');
    if (updatedEl && data.fetched_at) {
      const dt = new Date(data.fetched_at * 1000);
      updatedEl.textContent = `Synced inside Job Accelerator at ${dt.toLocaleTimeString()} (read-only, does not increment counter)`;
    }

    if (listEl) {
      if (!days.length) {
        listEl.innerHTML = '<div class="test-empty-state">No daily traffic records returned yet.</div>';
      } else {
        const maxVal = Math.max(1, ...days.map(d => Number(d.value || 0)));
        listEl.innerHTML = days.map(d => {
          const val = Number(d.value || 0);
          const pct = Math.max(4, Math.round((val / maxVal) * 100));
          return `
            <div style="display: grid; grid-template-columns: 96px 1fr 64px; align-items: center; gap: 10px; padding: 6px 10px; background: #0d131f; border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); font-family: var(--font-mono); font-size: 0.78rem;">
              <span style="color: var(--text-secondary);">${escapeHtml(String(d.day || ''))}</span>
              <div style="height: 8px; background: rgba(255,255,255,0.05); border-radius: 999px; overflow: hidden;">
                <div style="width: ${pct}%; height: 100%; background: var(--accent-cyan); border-radius: 999px;"></div>
              </div>
              <span style="text-align: right; font-weight: 700; color: var(--text-primary);">${val} ${val === 1 ? 'view' : 'views'}</span>
            </div>
          `;
        }).join('');
      }
    }
  } catch (err) {
    if (listEl) {
      listEl.innerHTML = `<div class="test-empty-state" style="color:#ef4444;">${escapeHtml(err.message)}</div>`;
    }
  } finally {
    if (btn) btn.disabled = false;
    if (btnTxt) btnTxt.textContent = 'Refresh';
  }
}

// --------------------------------------------------------------------------
// RESIDENTIAL PROXY & HYBRID ROUTING MANAGER
// --------------------------------------------------------------------------

function toggleProxyModal() {
  const modal = document.getElementById('proxy-modal');
  if (!modal) return;
  const isHidden = modal.style.display === 'none';
  modal.style.display = isHidden ? 'flex' : 'none';
  if (isHidden) {
    loadProxyStatus();
  }
}

function handleProxyOverlayClick(event) {
  if (event.target === document.getElementById('proxy-modal')) {
    toggleProxyModal();
  }
}

async function loadProxyStatus() {
  try {
    const res = await fetch('/api/proxy/status');
    if (!res.ok) return;
    const data = await res.json();
    const modeSelect = document.getElementById('proxy-mode-select');
    const listInput = document.getElementById('proxy-list-input');
    const badge = document.getElementById('proxy-modal-badge');
    const pill = document.getElementById('proxy-status-pill');

    if (modeSelect) modeSelect.value = data.mode || 'hybrid';
    if (listInput) {
      const activeRaw = (data.raw && data.raw.trim()) ? data.raw : '';
      listInput.value = activeRaw;
    }
    if (badge) badge.textContent = `${data.count || 0} Configured`;
    if (pill) {
      pill.textContent = (data.mode || 'hybrid').toUpperCase();
      pill.className = `proxy-status-pill ${data.mode || 'hybrid'}`;
    }
    const setProxy = document.getElementById('settings-proxy-pill');
    if (setProxy) {
      setProxy.textContent = (data.mode || 'hybrid').toUpperCase();
    }
    updateProxyHint(data.mode || 'hybrid');
  } catch (err) {
    console.warn('Could not load proxy status:', err);
  }
}

function onProxyModeChange() {
  const select = document.getElementById('proxy-mode-select');
  if (select) updateProxyHint(select.value);
}

function updateProxyHint(mode) {
  const hint = document.getElementById('proxy-mode-hint');
  if (!hint) return;
  if (mode === 'hybrid') {
    hint.textContent = 'Hybrid mode connects directly first and uses a configured proxy for connection failures. Some sources use proxies first. Access blocks wait for a later cycle.';
  } else if (mode === 'always') {
    hint.textContent = 'Always Active routes scraping requests through your configured proxy pool.';
  } else {
    hint.textContent = 'Disabled turns off all proxies. Requests will connect directly from your current network.';
  }
}

function resetToDefaultProxies() {
  const listInput = document.getElementById('proxy-list-input');
  if (listInput) {
    listInput.value = '';
    showToast('Proxy list cleared. Add your current provider before saving.', 'info');
  }
}

async function runProxyLiveTest() {
  const listInput = document.getElementById('proxy-list-input');
  const resultsGrid = document.getElementById('proxy-test-results');
  const btn = document.getElementById('btn-test-proxies');
  const btnText = document.getElementById('btn-test-proxies-text');

  if (!resultsGrid) return;
  const rawText = listInput ? listInput.value.trim() : '';
  if (!rawText) {
    resultsGrid.innerHTML = '<div class="test-empty-state" style="color:#ef4444;">Please enter at least one proxy before testing.</div>';
    return;
  }

  if (btn) btn.disabled = true;
  if (btnText) btnText.textContent = 'Testing...';
  resultsGrid.innerHTML = '<div class="test-empty-state">Pinging proxy nodes across global regions...</div>';

  try {
    const res = await fetch('/api/proxy/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proxies: rawText })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Test request failed');

    const results = data.results || [];
    if (!results.length) {
      resultsGrid.innerHTML = '<div class="test-empty-state">No valid proxies tested.</div>';
      return;
    }

    resultsGrid.innerHTML = results.map(r => {
      const isOk = r.status === 'ok';
      return `
        <div class="proxy-result-chip ${isOk ? 'ok' : 'error'}">
          <div class="chip-info">
            <span class="chip-proxy">${escapeHtml(r.proxy || '')}</span>
            <span class="chip-meta" style="color:var(--text-secondary); font-size:10px; display:block;">
              ${isOk ? `${escapeHtml(r.country || '')} (${escapeHtml(r.city || '')}) ? ${r.latency_ms}ms` : escapeHtml(r.error || 'Failed')}
            </span>
          </div>
          <span class="proxy-result-status ${isOk ? 'ok' : 'error'}">
            ${isOk ? '? OK' : '? FAIL'}
          </span>
        </div>
      `;
    }).join('');

    const okCount = results.filter(r => r.status === 'ok').length;
    showToast(`Tested ${results.length} proxies: ${okCount} working.`, okCount > 0 ? 'success' : 'error');
  } catch (err) {
    resultsGrid.innerHTML = `<div class="test-empty-state" style="color:#ef4444;">Test error: ${escapeHtml(err.message)}</div>`;
  } finally {
    if (btn) btn.disabled = false;
    if (btnText) btnText.textContent = 'Test Proxies Live';
  }
}

async function saveProxyConfiguration() {
  if (currentUserRole !== 'admin') return;
  const modeSelect = document.getElementById('proxy-mode-select');
  const listInput = document.getElementById('proxy-list-input');
  const feedback = document.getElementById('proxy-save-feedback');
  const btn = document.getElementById('btn-save-proxy-config');

  const mode = modeSelect ? modeSelect.value : 'hybrid';
  const rawList = listInput ? listInput.value.trim() : '';

  if (btn) btn.disabled = true;
  if (feedback) feedback.textContent = 'Saving...';

  try {
    const response = await fetch('/api/settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proxy_mode: mode, proxy_list: rawList })
    });
    if (!response.ok) throw new Error(`Proxy save failed (${response.status})`);

    const pill = document.getElementById('proxy-status-pill');
    if (pill) {
      pill.textContent = mode.toUpperCase();
      pill.className = `proxy-status-pill ${mode}`;
    }

    const badge = document.getElementById('proxy-modal-badge');
    const lines = rawList.split('\n').filter(l => l.trim() && !l.startsWith('#')).length;
    if (badge) badge.textContent = `${lines} Configured`;

    if (feedback) feedback.textContent = 'Settings saved successfully';
    showToast('Proxy settings saved & synchronized.', 'success');
    setTimeout(() => {
      if (feedback) feedback.textContent = '';
      toggleProxyModal();
    }, 1200);
  } catch (err) {
    if (feedback) feedback.textContent = `Error: ${err.message}`;
    showToast(`Failed to save proxies: ${err.message}`, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}


// ============================================================================
// CENTRALIZED GMAIL APPLICATION HUB
// ============================================================================
