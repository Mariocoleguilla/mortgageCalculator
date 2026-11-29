// This file is required by karma.conf.js and loads recursively all the .spec and framework files

import 'zone.js/testing';
import { LOCALE_ID, NgModule, provideZoneChangeDetection } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeEs from '@angular/common/locales/es';
import { getTestBed } from '@angular/core/testing';
import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting
} from '@angular/platform-browser-dynamic/testing';

registerLocaleData(localeEs);

/**
 * Match the runtime setup of the real app so tests behave like it:
 *  - Zone.js change detection (see main.ts); TestBed defaults to zoneless since Angular 21.
 *  - Spanish locale for the number/date pipes (see AppModule).
 */
@NgModule({ providers: [provideZoneChangeDetection(), { provide: LOCALE_ID, useValue: 'es-ES' }] })
class AppRuntimeTestingModule {}

// First, initialize the Angular testing environment.
getTestBed().initTestEnvironment(
  [BrowserDynamicTestingModule, AppRuntimeTestingModule],
  platformBrowserDynamicTesting(),
);
