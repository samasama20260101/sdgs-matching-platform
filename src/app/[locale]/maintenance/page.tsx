import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { Mark } from '@/components/app/Mark'
import { Heading, Lead, SectionLabel } from '@/components/app/ui'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params
    const t = await getTranslations({ locale, namespace: 'common.maintenance' })
    return {
        title: t('metaTitle'),
        robots: {
            index: false,
            follow: false,
        },
    }
}

export default async function MaintenancePage({ params }: { params: Promise<{ locale: string }> }) {
    const { locale } = await params
    const t = await getTranslations({ locale, namespace: 'common.maintenance' })
    return (
        <div className="app-frame min-h-dvh bg-paper text-ink">
            <main className="flex min-h-dvh flex-col justify-center gap-8 py-8">
                <span className="flex items-center gap-2">
                    <Mark />
                    <span className="font-logo text-lead font-[700]">{t('brand')}</span>
                </span>
                <div className="flex flex-col gap-2">
                    <span className="text-body text-mist">{t('badge')}</span>
                    <Heading>{t('title')}</Heading>
                    <Lead>{t('body')}</Lead>
                </div>
                <div className="flex flex-col gap-1 border-t border-line pt-6">
                    <SectionLabel>{t('noteTitle')}</SectionLabel>
                    <Lead>{t('noteBody')}</Lead>
                </div>
            </main>
        </div>
    )
}
