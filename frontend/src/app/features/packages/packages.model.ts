import { Expectations } from '../legal/legal.model';
import type { TeacherHotmartConnection } from '../../core/services/hotmart.service';
export interface PackageVersion {
  id: number; templateId: number; version: number;
  nameEn: string; nameEs: string; descriptionEn: string | null; descriptionEs: string | null;
  modality: 'individual' | 'group'; groupSize: number; billing: 'per_buyer' | 'per_group' | 'per_seat';
  sessionsCount: number; minutesPerSession: number; seatsCovered: number;
  priceAmount: number; currency: string; validityHours: number; policyVersionId: number;
  hotmartProductId: string | null; hotmartOfferCode: string | null; hotmartCheckoutUrl: string | null;
  expectations: Expectations | null;
}
/** `both`: lo elige el alumno al pagar. */
export type PaymentMethod = 'hotmart' | 'payoneer' | 'both';
export interface PackageTemplate {
  id: number; teacherId: number; templateKey: string; status: 'draft' | 'active' | 'paused' | 'archived';
  /** `null` cuando la plantilla quedó sin versión vigente (ver backend `classCatalog.present`): hay que completarla o reimportar. */
  current: PackageVersion | null;
  hotmartCheck?: HotmartCheck | null;
  /** Cómo se paga desde el enlace de compra; `stale` si el precio cambió después de guardar el link de Payoneer. */
  payment?: { method: PaymentMethod; url: string | null; stale: boolean };
  /** Con `current` null y versiones guardadas: la última, para precargar «Completar datos» sin reescribirlo todo. */
  lastVersion?: PackageVersion; versions?: PackageVersion[]; policy?:{version:number;rules:{refundWindowHours:number;refundMode?:string}};
}
/** Plantilla con versión vigente: la única que se puede ofrecer, activar o agrupar. */
export type CompleteTemplate = PackageTemplate & { current: PackageVersion };
export const hasVersion = (t: PackageTemplate): t is CompleteTemplate => t.current != null;
export interface ClassSettings { classesEnabledAt: string | null; salesPausedAt: string | null; acceptsInquiries: boolean; sessionBufferMinutes: number; minLeadTimeHours: number; photoUrl?: string | null; websiteUrl?: string | null; payoneerEnabled?: boolean }
/** Lo que el alumno ve del docente en las pantallas de compra. */
export interface TeacherFace { photoUrl?: string | null; websiteUrl?: string | null }
/** Totales de todas las ventas; `totals` va por moneda y ya descuenta lo reembolsado. */
export interface SalesSummary { paid: number; pending: number; totals: { currency: string; amount: number }[] }
/** Reglas de agenda del docente; los topes son los mismos que valida el servidor (`SCHEDULE_LIMITS`). */
export interface ScheduleRules { sessionBufferMinutes: number; minLeadTimeHours: number }
export const SCHEDULE_LIMITS: ScheduleRules = { sessionBufferMinutes: 120, minLeadTimeHours: 720 };
export interface ClassOffer {
  paymentMethod?: PaymentMethod;
  canCheckout?:boolean;canManage?:boolean;teacher?:TeacherFace;/** Solo para la docente que la envió. */buyerName?:string|null;
  id: number; conversationId: number; teacherId: number; buyerId: number; cohortId: number | null;
  templateVersionId: number; status: 'draft'|'sent'|'checkout_pending'|'paid'|'expired'|'cancelled'|'replaced';
  amount: number; currency: string; sessionsCount: number; minutesPerSession: number; seatsCovered: number;
  sentAt: string; expiresAt: string; replacesOfferId: number | null;
  snapshot: Omit<PackageVersion,'id'|'templateId'|'version'|'hotmartCheckoutUrl'> & {
    teacherName: string; templateVersion: number; policyVersion: number; beneficiaryIds: number[];
    policy: {freeCancelHours:number;maxPauseHours:number;maxPauses:number;refundWindowHours:number;refundMode?:string};
    legalDocuments: import('../legal/legal.model').SnapshotLegalDocument[];
  };
}
export interface ClassCohort {
  id:number; teacherId:number; templateVersionId:number; groupSize:number; acceptedCount:number;
  status:'forming'|'ready'|'cancelled'|'completed'; formingDeadlineAt:string; tentativeStartsAt:string;
  confirmedSession?: { id: number; startsAt: string } | null;
  members?:{userId:number;status:string;name?:string;conversationId?:number}[]; invitation?:{status:string};
}
export interface ClassOrder { id:number;offerId:number;provider:'fake'|'hotmart'|'payoneer';/** Payoneer: link con el que se paga y cuándo dijo el alumno que pagó. */payoneerUrl?:string|null;buyerReportedAt?:string|null;status:'pending'|'paid'|'failed'|'paid_needs_review'|'partially_refunded'|'refunded';amount:number;currency:string;reviewReason:string|null;checkoutExpiresAt?:string|null;reportedAmount?:number|null;reportedCurrency?:string|null;providerTransactionId?:string|null;providerProductId?:string|null;providerOfferCode?:string|null;purchaseStatus?:string|null;frozenFromStatus?:string|null;unitsAvailable?:number|null;unitsReserved?:number|null;unitsConsumed?:number|null }
export interface CheckoutState {offer:ClassOffer;order:ClassOrder|null;purchaseId:number|null}
export interface ClassPurchase {
  id:number;offerId:number;buyerId:number;/** Solo en la vista docente (GET /api/teacher/class-purchases). */buyerName?:string|null;teacherId:number;version:number;status:'active'|'paused'|'exhausted'|'expired'|'cancelled';
  expiresAt:string;paidAt:string;pausedAt:string|null;pauseCount:number;pausedHoursUsed?:number;minutesPerSession:number;seatsCovered:number;
  balance:{granted:number;available:number;reserved:number;consumed:number;expired:number;refunded:number};
  snapshot:ClassOffer['snapshot'];ledger?:{id:number;operation:string;units:number;createdAt:string;reason:string|null;fromBucket?:string;toBucket?:string}[];
  /** Créditos sumados (+) o restados (−) a mano sobre lo comprado. */adjustedUnits?:number;
  /** Importe pagado por la compra (orden). */paid?:{amount:number;currency:string}|null;
  /** Estado del reembolso de esta compra; null si no se pidió. */refund?:PurchaseRefund|null;
  /** Solo en la vista de administración (GET /api/admin/class-purchases/:id). */adjustments?:{id:number;units:number;direction:'add'|'remove'|'restore';reason:string|null;createdAt:string}[];
}

export interface PurchaseRefund{status:'requested'|'needs_information'|'manual_followup'|'manual_hotmart'|'manual_payoneer'|'queued'|'confirmed'|'reverted';amount:number;currency:string;refundedAmount:number}
export interface RefundPreview {
  purchaseId:number;orderId:number;provider:'fake'|'hotmart'|'payoneer';version:number;amount:number;currency:string;orderStatus:string;refundedAmount:number;deadline:string;deadlineVerified:boolean;
  classification:'standard_full_unused'|'individual_review';reservationsPending:boolean;consumed:number;available:number;reserved:number;type:string;quote:string;
  buyerId?:number;teacherId?:number;buyerName?:string|null;teacherName?:string|null;
  /** `reason` (nota interna) solo llega a administración; el comprador ve `message`. */
  requests:{id:number;type:string;classification:string;reason:string;createdAt:string;amount:number;currency:string;status:string;updates:{reason?:string;message:string|null;status:string;createdAt:string}[]}[];
}
export interface PaymentJob{id:number;topic:string;aggregateType:string|null;aggregateId:number;orderId:number|null;purchaseIds:number[];buyerNames:string[];status:string;attempts:number;lastError:string|null;runAt:string}

export const FROZEN_REASONS=['refund_mapping_mismatch','refund_amount_review','partial_refund_pending_validation'] as const;
export const isFrozenOrder=(o:ClassOrder)=>o.status==='paid_needs_review'&&!!o.reviewReason&&(FROZEN_REASONS as readonly string[]).includes(o.reviewReason);
export interface ProviderVerification{id:number;verifiedAt:string;verifiedBy:{id:number;name:string};guaranteeDays:number;checks:Record<string,boolean>;reason:string}
export interface ProviderRevocation{id:number;revokedAt:string;revokedBy:{id:number;name:string}|number|null;reason:string;verifiedAt:string}
export interface ProviderCandidate {
  id:number; name:string; testedAt:string; revision:string;
  packages: {id:number;nameEs:string;nameEn:string;priceAmount:number;currency:string;productId:string;offerCode:string;url:string;approved:boolean;linkedAfterApproval?:boolean}[];
}
export interface ClassProviderState{mode:'fake'|'verified'|'blocked';account?:'blocked'|'shared'|'connected'|'changed';candidates?:ProviderCandidate[];verification:(ProviderVerification & {teacherId?:number|null})|null;lastRevocation:ProviderRevocation|null}
export interface ProviderVerifyBody{checks:{account:true;format:true;guarantee:true;mapping:true};guaranteeDays:number;reason:string;teacherId?:number;revision?:string}

/** Conexión de consulta con la API de Hotmart. Las claves nunca vuelven del servidor. */
export interface HotmartApiState { connected: boolean; status: 'connected' | 'rejected' | 'disconnected'; account: string | null; checkedAt: string | null }
export interface HotmartPrice { amount: number; currency: string }
export interface HotmartProduct { id: string; name: string | null; guaranteeDays: number | null }
export interface HotmartOffer { code: string; name: string | null; price: HotmartPrice | null; converts: boolean; url: string | null }
/** Última comparación del paquete vigente con su oferta de Hotmart. */
export interface HotmartCheck { issues: string[]; warnings: string[]; offerPrice: HotmartPrice | null; checkedAt: string }
export interface ClassHotmartSetup extends TeacherHotmartConnection {
  approval: 'blocked' | 'changed' | 'connected' | 'shared' | 'fake';
  approvedPackageIds: number[] | null;
  classesEnabled: boolean;
  salesPaused: boolean;
}

export interface ClassSale extends ClassOrder {
  createdAt: string;
  buyerName: string | null;
  nameEs: string;
  nameEn: string;
  sessionsCount: number;
  minutesPerSession: number;
  /** Pago de Payoneer que la docente todavía puede confirmar. */
  canConfirm?: boolean;
}
