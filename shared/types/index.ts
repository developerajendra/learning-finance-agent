export interface Transaction {
  id: string;
  date: string;
  amount: number;
  description: string;
  category: string;
  type: "debit" | "credit";
  balance?: number;
  account?: string;
  source: "excel" | "ocr" | "kite" | "google-drive" | "manual" | "chat" | "whatsapp";
  sourceRef?: string;
  qualityGrade?: "A" | "B" | "C";
  createdAt?: string;
  updatedAt?: string;
}

export interface Category {
  id: string;
  name: string;
  type: "income" | "expense" | "investment" | "transfer";
  color?: string;
}

export interface FinancialSummary {
  totalIncome: number;
  totalExpenses: number;
  netBalance: number;
  categoryBreakdown: Record<string, number>;
}

export interface ChatMessage {
  followUps?: string[];
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  charts?: ChartData[];
  tables?: TableData[];
}

export interface ChartData {
  type: "bar" | "line" | "pie" | "area";
  data: any[];
  options?: any;
}

export interface TableData {
  headers: string[];
  rows: any[][];
}

export interface FileUpload {
  id: string;
  filename: string;
  type: "excel" | "pdf" | "image";
  status: "uploading" | "processing" | "completed" | "error";
  progress?: number;
  error?: string;
  data?: Transaction[];
}

export interface Investment {
  id: string;
  name: string; // e.g., "PPF", "FD", "Mutual Fund"
  amount: number; // Original amount in originalCurrency
  currency?: string; // Original currency: "INR" | "NPR" | "USD"
  originalAmount?: number; // Original amount in the selected currency (before conversion)
  originalCurrency?: string; // Original currency if different from currency field
  type: "ppf" | "epf" | "nps" | "retirement-other" | "fd" | "mutual-fund" | "stocks" | "bonds" | "other";
  purpose?: (typeof import("@/shared/schemas/finance").INVESTMENT_PURPOSES)[number] | null;
  assetType?: "fixed" | "liquid"; // Fixed Asset (Property, Gold) or Liquid Asset (others)
  startDate: string;
  endDate?: string; // Optional
  maturityDate?: string; // Optional
  maturityAmount?: number; // Maturity amount in INR (always converted to INR for calculations)
  originalMaturityAmount?: number; // Original maturity amount in the selected currency (before conversion)
  interestRate?: number;
  compoundingMonths?: number; // FD interest compounding period in months (default 3 = quarterly)
  ruleLabel?: string; // e.g., "5x in 12 Years"
  ruleFormula?: string; // JavaScript formula to calculate value based on date, e.g., "principal * Math.pow(5, (daysElapsed / (12 * 365)))"
  description?: string;
  status: "active" | "matured" | "closed"; // closed = excluded from net worth & totals
  isPublished: boolean; // Draft (false) or Published (true)
  tags?: string[]; // Optional tags (e.g., "added from gmail", "auto-imported")
  source?: string; // Origin of the record, e.g. "whatsapp", "chat", "gmail"
  sourceRef?: string; // Source-specific identity used for idempotent writes
  createdAt: string;
  updatedAt: string;
}

export interface LoanChange {
  recordedAt: string;
  previousDate: string;
  previousBalance: number;
  previousRate: number;
  previousEmi: number;
  outstandingAmount: number;
  interestRate: number;
  emiAmount: number;
  prepayment?: number;
  note?: string;
}

export interface Loan {
  changes?: LoanChange[];
  balanceWarning?: string;
  balanceDate?: string;

  id: string;
  name: string; // e.g., "House Loan", "Car Loan"
  type: "home-loan" | "car-loan" | "personal-loan" | "education-loan" | "other";
  principalAmount: number;
  outstandingAmount: number;
  interestRate: number;
  startDate: string;
  endDate?: string; // Loan tenure end date
  emiAmount: number;
  emiDate: number; // Day of month
  tenureMonths: number;
  description?: string;
  status: "active" | "closed" | "foreclosed";
  isPublished: boolean; // Draft (false) or Published (true)
  createdAt: string;
  updatedAt: string;
  /** Latest monthly statement up to the current month (set by the portfolio snapshot API) */
  latestStatement?: { year: number; month: number; outstandingAmount: number; emiAmount: number };
  /** Month of the earliest statement (set by the portfolio snapshot API) */
  firstStatement?: { year: number; month: number };
  /** Where outstandingAmount came from: the latest statement, or the loan record itself */
  outstandingSource?: "statement" | "record";
}

export interface LoanMonthlySnapshot {
  id: string;
  loanId: string;
  year: number;
  month: number;
  outstandingAmount: number;
  principalPaid: number; // Principal paid in this month
  interestPaid: number; // Interest paid in this month
  emiAmount: number;
  interestRate: number;
  remainingTenureMonths: number;
  snapshotDate: string; // ISO date when snapshot was taken (end of month)
  createdAt: string;
  updatedAt: string;
}

export interface Property {
  id: string;
  name: string; // e.g., "House", "Plot", "Commercial Property"
  type: "house" | "plot" | "apartment" | "commercial" | "land" | "other";
  assetType?: "fixed" | "liquid"; // Fixed Asset (Property, Gold) or Liquid Asset (others)
  purchasePrice: number;
  currentValue?: number;
  purchaseDate: string;
  location: string;
  description?: string;
  status: "owned" | "rented-out" | "under-construction";
  isPublished: boolean; // Draft (false) or Published (true)
  createdAt: string;
  updatedAt: string;
}

export interface BankBalance {
  id: string;
  bankName: string; // e.g., "HDFC Bank", "SBI", "ICICI Bank"
  accountNumber?: string; // Optional for privacy
  accountType: "savings" | "current" | "salary" | "fd" | "rd" | "other";
  assetType?: "fixed" | "liquid"; // Fixed Asset (Property, Gold) or Liquid Asset (others)
  balance: number; // Current balance in INR (always converted to INR for calculations)
  currency: string; // Original currency: "INR" | "NPR" | "USD"
  originalAmount?: number; // Original amount in the selected currency (before conversion)
  originalCurrency?: string; // Original currency if different from currency field (for backward compatibility)
  lastUpdated: string; // ISO date string
  description?: string;
  status: "active" | "closed" | "dormant";
  isPublished: boolean; // Draft (false) or Published (true)
  createdAt: string;
  updatedAt: string;
  // Receivables-specific fields
  issueDate?: string; // Date when the receivable was issued/given (ISO date string)
  dueDate?: string; // Expected date when receivable should be received (ISO date string)
  interestRate?: number; // Annual interest rate as percentage (e.g., 12 for 12%)
  paidDate?: string; // Date when the receivable was marked as paid (ISO date string)
  settledAmount?: number; // Final amount actually received (INR) when marked as paid
  tags?: string[]; // Tags to identify receivables (e.g., ['receivable'])
}

export interface PortfolioSummary {
  totalInvestments: number;
  totalLoans: number;
  totalProperties: number;
  netWorth: number; // Investments + Properties - Loans
  investmentBreakdown: Record<string, number>;
  loanBreakdown: Record<string, number>;
  propertyBreakdown: Record<string, number>;
}

export interface DynamicCategory {
  id: string;
  name: string;
  type: "investment" | "loan" | "property" | "expense" | "income";
  subcategories?: string[];
  description?: string;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryLearning {
  id: string;
  pattern: string; // Text pattern to match
  category: string; // Category name
  confidence: number; // 0-1
  usageCount: number;
  successRate: number; // 0-1
  createdAt: string;
  lastUsed: string;
}

export interface PortfolioCategory {
  id: string;
  name: string; // Display name (e.g., "Cryptocurrency", "Gold", "Real Estate Investment Trust")
  slug: string; // URL-friendly identifier (e.g., "cryptocurrency", "gold", "reit")
  icon?: string; // Icon name from lucide-react (e.g., "TrendingUp", "PieChart")
  href: string; // Route path (e.g., "/portfolio/cryptocurrency")
  type: "investment" | "loan" | "property" | "bank-balance"; // Category type
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FinancialSnapshot {
  id: string;
  year: number;
  month?: number; // Optional: only for current/upcoming years, null for past years
  period: "yearly" | "monthly"; // Type of snapshot
  snapshotDate: string; // ISO date when snapshot was taken (end of month for monthly)
  
  // Portfolio data
  totalInvestments: number;
  totalLoans: number;
  totalProperties: number;
  totalBankBalances: number;
  totalReceivables: number;
  totalPayables?: number;
  totalStocks: number;
  totalMutualFunds: number;
  totalPPF: number;
  totalFixedAssets: number;
  totalLiquidAssets: number;
  netWorth: number;
  
  // Transaction data
  totalIncome: number;
  totalExpenses: number;
  netBalance: number;
  
  // Breakdowns
  investmentBreakdown: Record<string, number>;
  loanBreakdown: Record<string, number>;
  propertyBreakdown: Record<string, number>;
  categoryBreakdown: Record<string, number>;

  /** Calculated more than a week after the period ended: undated records carry later values */
  isEstimated?: boolean;
  /** 1 = EPF and PPF/NPS records may sit in liquid assets; 2 = always locked (fixed); 3 = PPF follows asset type */
  calcVersion?: number;
  /** Cost basis of market holdings at the period end; null when not measured */
  marketCost?: number | null;

  createdAt: string;
  updatedAt: string;
}

export interface ArchiveGrowthMetrics {
  monthlyGrowth: {
    netWorth: number; // % change from previous month
    totalInvestments: number;
    totalIncome: number;
    totalExpenses: number;
  };
  yearlyGrowth: {
    netWorth: number; // % change from same month last year
    totalInvestments: number;
    totalIncome: number;
    totalExpenses: number;
  };
}


// ─── Broker holdings (Zerodha Kite) ─────────────────────────────────

export interface ZerodhaStock {
  lastUpdated?: string;
  tradingsymbol: string;
  exchange: string;
  instrument_token: string;
  quantity: number;
  average_price: number;
  last_price: number;
  pnl: number;
  pnl_percentage: number;
}

export interface ZerodhaMutualFund {
  lastUpdated?: string;
  tradingsymbol: string;
  fund_name: string;
  folio: string;
  quantity: number;
  average_price: number;
  last_price: number;
  pnl: number;
  pnl_percentage: number;
}

export interface ZerodhaPortfolio {
  stocks: ZerodhaStock[];
  mutualFunds: ZerodhaMutualFund[];
  totalValue: number;
  totalPnl: number;
  totalPnlPercentage: number;
}

// ─── Provident fund ─────────────────────────────────────────────────

export interface PPFAccount {
  id: string;
  memberId?: string;
  memberName?: string;
  establishmentId?: string;
  establishmentName?: string;
  depositEmployeeShare: number;
  depositEmployerShare: number;
  withdrawEmployeeShare: number;
  withdrawEmployerShare: number;
  pensionContribution: number;
  grandTotal: number;
  extractedFrom?: string;
  extractedAt: string;
  lastUpdated?: string;
  rawData?: unknown;
}

// ─── Subscriptions ──────────────────────────────────────────────────

export interface Subscription {
  id: string;
  name: string;
  plan?: string;
  category: "AI tools" | "Entertainment" | "Cloud & storage" | "Other";
  /** Price per billing cycle, in `currency` */
  amount: number;
  currency: "INR" | "USD" | "NPR";
  cycle: "Monthly" | "Yearly";
  /** yyyy-mm-dd — next renewal, or the end date when `ends` is true */
  nextDate: string;
  ends: boolean;
  status: "Active" | "Cancelled";
  paidWith?: string;
  notes?: string;
  /** Remind 3 days before nextDate */
  remind: boolean;
  color?: string;
  monogram?: string;
  createdAt: string;
  updatedAt: string;
}

// ─── Budget ─────────────────────────────────────────────────────────

export interface BudgetItem {
  id: string;
  kind: "expense" | "income";
  name: string;
  /** Expense: Home | Utilities | Transport | Living | Education | Health | Insurance | Other · Income: Salary | Other income */
  category: string;
  /** fixed = paid once per occurrence; variable = spent against a cap */
  costType: "fixed" | "variable";
  frequency: "monthly" | "yearly";
  /** Planned INR per occurrence (per month, or per year for yearly items) */
  amount: number;
  /** 1–31; undefined = any time in the month */
  dueDay?: number;
  /** 1–12, yearly items only */
  dueMonth?: number;
  paidFrom?: string;
  loanId?: string;
  notes?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetEntry {
  id: string;
  itemId: string;
  /** yyyy-mm the entry counts towards */
  month: string;
  amount: number;
  /** yyyy-mm-dd */
  date: string;
  note?: string;
  createdAt: string;
}
