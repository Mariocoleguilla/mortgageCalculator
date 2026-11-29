import { Injectable } from '@angular/core';
import { initializeApp, getApp, getApps } from 'firebase/app';
import { getFirestore, doc, setDoc, getDoc, deleteDoc, Firestore } from 'firebase/firestore';
import { environment } from 'src/environments/environment';
import { AuthService } from './auth.service';

/** Documents stored per user under users/{uid}/settings/{name}. */
export type SettingsDoc = 'mortgage' | 'savings' | 'installment';

export interface UserCloudData {
  mortgage: any;
  savings: any;
  /** Installment selected in the amortization table ("where I am today"). */
  installment: any;
}

const SETTINGS_DOCS: SettingsDoc[] = ['mortgage', 'savings', 'installment'];

@Injectable({
  providedIn: 'root'
})
export class DbService {
  private db: Firestore | null = null;

  constructor(private authService: AuthService) {
    if (!this.authService.isMockMode) {
      try {
        const config = environment.firebase;
        const app = getApps().length === 0 ? initializeApp(config) : getApp();
        this.db = getFirestore(app);
      } catch (error) {
        console.error('Failed to initialize Cloud Firestore, falling back to mock storage:', error);
      }
    }
  }

  saveMortgageData(uid: string, data: any): Promise<void> {
    return this.saveDoc(uid, 'mortgage', data);
  }

  saveSavingsData(uid: string, data: any): Promise<void> {
    return this.saveDoc(uid, 'savings', data);
  }

  saveSelectedInstallment(uid: string, installment: any): Promise<void> {
    return this.saveDoc(uid, 'installment', installment);
  }

  async getUserData(uid: string): Promise<UserCloudData | null> {
    if (this.useMock) {
      const read = (name: SettingsDoc) => {
        const raw = localStorage.getItem(this.mockKey(uid, name));
        return raw ? JSON.parse(raw) : null;
      };
      return { mortgage: read('mortgage'), savings: read('savings'), installment: read('installment') };
    }

    try {
      const [mortgage, savings, installment] = await Promise.all(
        SETTINGS_DOCS.map(name => getDoc(doc(this.db!, 'users', uid, 'settings', name)))
      );
      return {
        mortgage: mortgage.exists() ? mortgage.data() : null,
        savings: savings.exists() ? savings.data() : null,
        installment: installment.exists() ? installment.data() : null,
      };
    } catch (error) {
      console.error('Error fetching user data from Firestore:', error);
      return null;
    }
  }

  async clearUserData(uid: string): Promise<void> {
    await Promise.all(SETTINGS_DOCS.map(name => this.saveDoc(uid, name, null)));
  }

  /**
   * Replaces a settings document. Empty data (null or {}) deletes it: Firestore
   * rejects `setDoc(ref, null)`, and merging `{}` would leave the old values in place.
   */
  private async saveDoc(uid: string, name: SettingsDoc, data: any): Promise<void> {
    const isEmpty = data === null || data === undefined
      || (typeof data === 'object' && Object.keys(data).length === 0);

    if (this.useMock) {
      if (isEmpty) {
        localStorage.removeItem(this.mockKey(uid, name));
      } else {
        localStorage.setItem(this.mockKey(uid, name), JSON.stringify(data));
      }
      return;
    }

    try {
      const ref = doc(this.db!, 'users', uid, 'settings', name);
      if (isEmpty) {
        await deleteDoc(ref);
      } else {
        await setDoc(ref, data);
      }
    } catch (error) {
      console.error(`Error saving ${name} data to Firestore:`, error);
      throw error;
    }
  }

  private get useMock(): boolean {
    return this.authService.isMockMode || !this.db;
  }

  private mockKey(uid: string, name: SettingsDoc): string {
    return `mock_db_${uid}_${name}`;
  }
}
