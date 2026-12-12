import { Injectable } from '@angular/core';
import { BehaviorSubject, combineLatest, map, Observable } from 'rxjs';
import { AuthService } from './auth.service';
import { DbService, SettingsDoc } from './db.service';
import { rateTypeOf, ScheduleRow } from './mortgage-schedule';
import { FormMortgage } from '../models/form-mortgage/form-mortgage.module';

const DOC_LABELS: Record<SettingsDoc, string> = {
  mortgage: 'hipoteca',
  savings: 'calculadora de ahorro',
  installment: 'cuota seleccionada',
};

/** Installment picked in the amortization table (older saves only have period and capital). */
export type SelectedInstallment = Pick<ScheduleRow, 'period' | 'remainingCapital'> & Partial<ScheduleRow>;

const SESSION_KEY = 'mortgageFormData';
const SESSION_KEY_INSTALLMENT = 'mortgageSelectedInstallment';
const SESSION_KEY_SAVINGS = 'mortgageSavingsData';

@Injectable({
  providedIn: 'root'
})
export class MortgageService {

  /** True while the user's data is being downloaded from Firestore after signing in. */
  private _syncing = new BehaviorSubject<boolean>(false);
  syncing$ = this._syncing.asObservable();

  /** Last problem talking to Firestore, shown to the user (null when everything is fine). */
  private _cloudError = new BehaviorSubject<string | null>(null);
  cloudError$ = this._cloudError.asObservable();

  dismissCloudError(): void {
    this._cloudError.next(null);
  }

  /** Firebase is still restoring the session or downloading the user's data. */
  loading$!: Observable<boolean>;

  private _hasMortgageData = new BehaviorSubject<boolean>(false);
  hasMortgageData$ = this._hasMortgageData.asObservable();

  // Subject to show a warning when redirected from a protected route
  private _needsMortgageDataWarning = new BehaviorSubject<boolean>(false);
  needsMortgageDataWarning$ = this._needsMortgageDataWarning.asObservable();

  setNeedsMortgageDataWarning(value: boolean) {
    this._needsMortgageDataWarning.next(value);
  }

  /** Tool to go back to when the user picks a row in the amortization table. */
  pendingSimulatorRoute: '/simulator' | '/prepay-vs-save' = '/simulator';

  /** The user's mortgage (amounts in EUR), or null before it is entered. */
  public formData = new BehaviorSubject<FormMortgage | null>(null);
  formData$ = this.formData.asObservable();

  // Persistently selected installment (from amortization table row click)
  public selectedInstallment = new BehaviorSubject<SelectedInstallment | null>(null);
  selectedInstallment$ = this.selectedInstallment.asObservable();

  // Persistently saved savings calculator data
  public savingsData = new BehaviorSubject<any>(null);
  savingsData$ = this.savingsData.asObservable();

  constructor(
    private authService: AuthService,
    private dbService: DbService
  ) {
    // Restore mortgage data from sessionStorage on startup
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        this.formData.next(parsed);
        this._hasMortgageData.next(true);
      } catch {
        sessionStorage.removeItem(SESSION_KEY);
      }
    }

    // Restore selected installment from sessionStorage on startup
    const savedInstallment = sessionStorage.getItem(SESSION_KEY_INSTALLMENT);
    if (savedInstallment) {
      try {
        this.selectedInstallment.next(JSON.parse(savedInstallment));
      } catch {
        sessionStorage.removeItem(SESSION_KEY_INSTALLMENT);
      }
    }

    // Restore savings data from sessionStorage on startup
    const savedSavings = sessionStorage.getItem(SESSION_KEY_SAVINGS);
    if (savedSavings) {
      try {
        this.savingsData.next(JSON.parse(savedSavings));
      } catch {
        sessionStorage.removeItem(SESSION_KEY_SAVINGS);
      }
    }

    this.loading$ = combineLatest([this.authService.authReady$, this._syncing]).pipe(
      map(([ready, syncing]) => !ready || syncing),
    );

    // Sync Firestore data when user authentication state changes
    this.authService.user$.subscribe(user => {
      if (user) {
        this.syncWithCloud(user.uid);
      }
    });
  }

  /**
   * On login, the cloud wins when it has data; otherwise what the user did before
   * logging in is uploaded. The selected installment only makes sense for the
   * mortgage it was picked from, so it follows the mortgage that ends up active.
   */
  private async syncWithCloud(uid: string): Promise<void> {
    this._syncing.next(true);
    try {
      await this.applyCloudData(uid);
    } catch (error) {
      console.error('Could not load the cloud data:', error);
      this.reportCloudError('read', error);
    } finally {
      this._syncing.next(false);
    }
  }

  private async applyCloudData(uid: string): Promise<void> {
    const cloudData = await this.dbService.getUserData(uid);
    if (!cloudData) return;
    // Documents that could not be read are left alone: neither loaded nor overwritten
    const failed = new Set(cloudData.failed ?? []);
    if (failed.size) this.reportCloudError('read', cloudData.error, cloudData.failed);

    const localMortgage = this.formData.value;
    const localInstallment = this.selectedInstallment.value;
    const cloudMortgage = cloudData.mortgage?.amount ? cloudData.mortgage : null;

    if (failed.has('mortgage')) {
      // Keep whatever is local
    } else if (cloudMortgage) {
      this.formData.next(cloudMortgage);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(cloudMortgage));
      this._hasMortgageData.next(true);

      if (failed.has('installment')) {
        if (!sameMortgage(localMortgage, cloudMortgage)) this.setInstallmentLocally(null);
      } else if (cloudData.installment) {
        this.setInstallmentLocally(cloudData.installment);
      } else if (localInstallment && sameMortgage(localMortgage, cloudMortgage)) {
        this.persist(this.dbService.saveSelectedInstallment(uid, localInstallment));
      } else {
        // The local installment belonged to a different mortgage
        this.setInstallmentLocally(null);
      }
    } else if (localMortgage?.amount) {
      // Firestore is empty but local has data, upload it
      this.persist(this.dbService.saveMortgageData(uid, localMortgage));
      if (localInstallment && !failed.has('installment')) {
        this.persist(this.dbService.saveSelectedInstallment(uid, localInstallment));
      }
    }

    if (failed.has('savings')) {
      // Keep whatever is local
    } else if (cloudData.savings) {
      this.savingsData.next(cloudData.savings);
      sessionStorage.setItem(SESSION_KEY_SAVINGS, JSON.stringify(cloudData.savings));
    } else if (this.savingsData.value) {
      this.persist(this.dbService.saveSavingsData(uid, this.savingsData.value));
    }
  }

  setFormData(data: FormMortgage) {
    // An installment picked for another mortgage (amount, rate, term...) is no longer valid
    if (this.selectedInstallment.value && !sameMortgage(this.formData.value, data)) {
      this.clearSelectedInstallment();
    }

    this.formData.next(data); // Update form data
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
    this._hasMortgageData.next(true);

    const user = this.authService.currentUser;
    if (user) {
      this.persist(this.dbService.saveMortgageData(user.uid, data));
    }
  }

  get hasMortgageData(): boolean {
    return this._hasMortgageData.value;
  }

  clearFormData() {
    this.clearLocalData();
    const user = this.authService.currentUser;
    if (user) {
      this.persist(this.dbService.clearUserData(user.uid));
    }
  }

  /** Saves the installment picked in the amortization table, locally and in the cloud. */
  setSelectedInstallment(installment: SelectedInstallment) {
    this.setInstallmentLocally(installment);
    const user = this.authService.currentUser;
    if (user) {
      this.persist(this.dbService.saveSelectedInstallment(user.uid, installment));
    }
  }

  clearSelectedInstallment() {
    this.setInstallmentLocally(null);
    const user = this.authService.currentUser;
    if (user) {
      this.persist(this.dbService.saveSelectedInstallment(user.uid, null));
    }
  }

  setSavingsData(data: any) {
    this.savingsData.next(data);
    sessionStorage.setItem(SESSION_KEY_SAVINGS, JSON.stringify(data));

    const user = this.authService.currentUser;
    if (user) {
      this.persist(this.dbService.saveSavingsData(user.uid, data));
    }
  }

  clearSavingsData() {
    this.savingsData.next(null);
    sessionStorage.removeItem(SESSION_KEY_SAVINGS);

    const user = this.authService.currentUser;
    if (user) {
      this.persist(this.dbService.saveSavingsData(user.uid, null));
    }
  }

  /** Clears this browser's copy only (the cloud is left untouched). */
  clearLocalData() {
    this.formData.next(null);
    sessionStorage.removeItem(SESSION_KEY);
    this._hasMortgageData.next(false);
    this.setInstallmentLocally(null);
    this.savingsData.next(null);
    sessionStorage.removeItem(SESSION_KEY_SAVINGS);
  }

  private setInstallmentLocally(installment: SelectedInstallment | null) {
    this.selectedInstallment.next(installment);
    if (installment) {
      sessionStorage.setItem(SESSION_KEY_INSTALLMENT, JSON.stringify(installment));
    } else {
      sessionStorage.removeItem(SESSION_KEY_INSTALLMENT);
    }
  }

  /** Cloud writes are fire-and-forget: the local copy stays valid, but the user is told. */
  private persist(write: Promise<void>): void {
    write.catch(error => this.reportCloudError('write', error));
  }

  private reportCloudError(kind: 'read' | 'write', error: unknown, docs?: SettingsDoc[]): void {
    const code = String((error as any)?.code ?? (error as any)?.name ?? 'unknown');
    const denied = code.includes('permission');
    const what = docs?.length ? ` (${docs.map(d => DOC_LABELS[d]).join(', ')})` : '';
    const base = kind === 'read'
      ? `No se han podido cargar tus datos de la nube${what}.`
      : 'No se han podido guardar tus cambios en la nube; de momento solo están en este navegador.';
    const hint = denied
      ? 'Firebase ha denegado el acceso: revisa las reglas de Firestore.'
      : 'Revisa tu conexión e inténtalo de nuevo.';
    this._cloudError.next(`${base} ${hint} [${code}]`);
  }
}

/**
 * True when both describe the same loan (same amount, rates, term and payment frequency),
 * so a selected installment still points to the same schedule.
 * Amounts get converted to/from the display currency, so allow rounding noise.
 */
function sameMortgage(a: FormMortgage | null, b: FormMortgage | null): boolean {
  if (!a?.amount || !b?.amount) return false;
  const type = rateTypeOf(a);
  const same = Math.abs(a.amount - b.amount) < 0.5
    && a.interestRate === b.interestRate
    && a.years === b.years
    && (a.periodsPerYear ?? 12) === (b.periodsPerYear ?? 12)
    && type === rateTypeOf(b);
  if (!same || type === 'fixed') return same;
  return a!.fixedYears === b!.fixedYears && a!.spread === b!.spread && a!.euribor === b!.euribor;
}
