'use client'

// 呼び名・年齢・国と地域・言語(はじめの質問と「マイページ」の両方で使う)。
// 名前・電話番号・住所・性別・生年月日は聞かない(盤 11)。市区町村は一覧から選び、団体コードで持つ(番地まで書けないように。#173)
import { useEffect, useId, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { localeLabels, locales, type AppLocale } from '@/i18n/routing'
import { sortedCountries } from '@/lib/constants/countries'
import { DISPLAY_NAME_MAX } from '@/lib/validation/person'
import { needsGuardianConsent, parseAgeInput } from '@/lib/domain/age'
import { GuardianConsentNote } from './GuardianConsentNote'
import { SelectField, TextField } from './ui'

export type ProfileDraft = {
  displayName: string
  age: string
  country: string
  regionCode: string
  municipalityCode: string
  locale: AppLocale
}

export type RegionDraft = Pick<ProfileDraft, 'country' | 'regionCode' | 'municipalityCode'>

type Region = { code: string; name_local: string; name_en: string }
type Municipality = { code: string; name: string; kind: string }

export function emptyProfileDraft(locale: AppLocale): ProfileDraft {
  return { displayName: '', age: '', country: locale === 'ja' ? 'JP' : '', regionCode: '', municipalityCode: '', locale }
}

export function profileDraftErrors(d: ProfileDraft) {
  const age = Number(d.age)
  return {
    displayName: d.displayName.trim().length === 0 || d.displayName.trim().length > DISPLAY_NAME_MAX,
    age: !/^\d{1,3}$/.test(d.age.trim()) || age > 130,
    country: !/^[A-Z]{2}$/.test(d.country),
  }
}

// 読んだ地域はどの国のものかと一緒に持ち、今の国のものだけを出す(国を替えた直後に前の国の地域を選ばせない)
function useRegions(country: string) {
  const [loaded, setLoaded] = useState<{ country: string; regions: Region[] }>({ country: '', regions: [] })
  useEffect(() => {
    if (!country) return
    let alive = true
    fetch(`/api/regions?country=${encodeURIComponent(country)}&level=${country === 'JP' ? 'prefecture' : 'province'}`)
      .then((r) => (r.ok ? r.json() : { regions: [] }))
      .then((d: { regions?: Region[] }) => { if (alive) setLoaded({ country, regions: d.regions ?? [] }) })
      .catch(() => { if (alive) setLoaded({ country, regions: [] }) })
    return () => { alive = false }
  }, [country])
  return loaded.country === country ? loaded.regions : []
}

// 都道府県の市区町村(日本だけ)。読んだ一覧はどの都道府県のものかと一緒に持つ
export function useMunicipalities(country: string, regionCode: string) {
  const key = country === 'JP' && /^JP-\d{2}$/.test(regionCode) ? regionCode : ''
  const [loaded, setLoaded] = useState<{ key: string; list: Municipality[] }>({ key: '', list: [] })
  useEffect(() => {
    if (!key) return
    let alive = true
    fetch(`/api/municipalities?prefecture=${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? r.json() : { municipalities: [] }))
      .then((d: { municipalities?: Municipality[] }) => { if (alive) setLoaded({ key, list: d.municipalities ?? [] }) })
      .catch(() => { if (alive) setLoaded({ key, list: [] }) })
    return () => { alive = false }
  }, [key])
  return key && loaded.key === key ? loaded.list : []
}

// 国・都道府県・市区町村(代理の登録でも、本人の地域を同じ決まりで選んでもらう)。都道府県と市区町村は任意。
// regionOnly: 市区町村は聞かず、都道府県までを選んでもらう(個人の支え手の活動する地域)
export function RegionFields({ value, onChange, countryLabel, countryError = null, regionOnly = false }: { value: RegionDraft; onChange: (v: RegionDraft) => void; countryLabel?: string; countryError?: string | null; regionOnly?: boolean }) {
  const t = useTranslations('app.profile')
  const uiLocale = useLocale()
  const countries = useMemo(() => sortedCountries(uiLocale), [uiLocale])
  const regions = useRegions(value.country)
  const municipalities = useMunicipalities(value.country, regionOnly ? '' : value.regionCode)
  const countryErrorId = useId()
  return (
    <>
      <div className="flex flex-col gap-2">
        <SelectField
          label={countryLabel ?? t('country')}
          value={value.country}
          onChange={(e) => onChange({ country: e.target.value, regionCode: '', municipalityCode: '' })}
          aria-invalid={countryError ? true : undefined}
          aria-describedby={countryError ? countryErrorId : undefined}
        >
          <option value="">{t('choose')}</option>
          {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </SelectField>
        {countryError && <span id={countryErrorId} className="text-note text-coral">{countryError}</span>}
      </div>
      {regions.length > 0 && (
        <SelectField label={t('region')} hint={regionOnly ? undefined : t('optional')} value={value.regionCode} onChange={(e) => onChange({ country: value.country, regionCode: e.target.value, municipalityCode: '' })}>
          <option value="">{t('choose')}</option>
          {regions.map((r) => <option key={r.code} value={r.code}>{uiLocale === 'ja' ? r.name_local : r.name_en}</option>)}
        </SelectField>
      )}
      {municipalities.length > 0 && (
        <SelectField label={t('city')} hint={t('cityHint')} value={value.municipalityCode} onChange={(e) => onChange({ country: value.country, regionCode: value.regionCode, municipalityCode: e.target.value })}>
          <option value="">{t('choose')}</option>
          {municipalities.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
        </SelectField>
      )}
    </>
  )
}

export function ProfileFields({ draft, onChange, showErrors }: { draft: ProfileDraft; onChange: (d: ProfileDraft) => void; showErrors: boolean }) {
  const t = useTranslations('app.profile')
  const errors = profileDraftErrors(draft)
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...draft, ...patch })
  // 打っている途中(「30」の「3」)で案内が出たり消えたりしないよう、欄を離れてから出す
  const [ageFocused, setAgeFocused] = useState(false)
  return (
    <div className="flex flex-col gap-6">
      <TextField
        label={t('displayName')}
        hint={t('displayNameHint')}
        value={draft.displayName}
        maxLength={DISPLAY_NAME_MAX}
        autoComplete="nickname"
        onChange={(e) => set({ displayName: e.target.value })}
        error={showErrors && errors.displayName ? t('displayNameError') : null}
      />
      <TextField
        label={t('age')}
        hint={t('ageHint')}
        inputMode="numeric"
        pattern="[0-9]*"
        value={draft.age}
        maxLength={3}
        onChange={(e) => set({ age: e.target.value.replace(/[^0-9]/g, '') })}
        error={showErrors && errors.age ? t('ageError') : null}
        short
        onFocus={() => setAgeFocused(true)}
        onBlur={() => setAgeFocused(false)}
      />
      {!ageFocused && needsGuardianConsent(parseAgeInput(draft.age)) && <GuardianConsentNote />}
      <RegionFields value={draft} onChange={set} countryError={showErrors && errors.country ? t('countryError') : null} />
      <SelectField label={t('language')} value={draft.locale} onChange={(e) => set({ locale: e.target.value as AppLocale })}>
        {locales.map((l) => <option key={l} value={l}>{localeLabels[l]}</option>)}
      </SelectField>
    </div>
  )
}

// 市区町村は、都道府県を選んだ日本の人だけ(API も同じ決まりで確かめる)
export function regionPayload(d: RegionDraft) {
  return {
    country: d.country,
    regionCode: d.regionCode || null,
    municipalityCode: d.country === 'JP' && d.regionCode ? d.municipalityCode || null : null,
  }
}

export function draftToPayload(d: ProfileDraft) {
  return {
    displayName: d.displayName,
    age: Number(d.age),
    ...regionPayload(d),
    locale: d.locale,
  }
}
