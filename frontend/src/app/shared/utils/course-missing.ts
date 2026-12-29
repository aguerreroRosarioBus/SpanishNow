import { I18nService } from '../../core/i18n/i18n.service';
import { CertificateStatus, Unit } from '../../core/models/course.model';
import { formatUnlockDate } from './release-date';

/** «Falta 1 cuestionario para obtener tu certificado.» (o lecciones, o las dos cosas). */
export function missingForCertificate(i18n: I18nService, cert: CertificateStatus): string {
  const { stories: lessons, quizzes: tests } = cert.missing;
  const stories = i18n.t('student.missingStoryCount', { count: lessons });
  const quizzes = i18n.t('student.missingQuizCount', { count: tests });
  if (lessons > 0 && tests > 0) return i18n.t('student.missingBoth', { stories, quizzes });
  if (lessons > 0) return i18n.t('student.missingStories', { stories, count: lessons });
  if (tests > 0) return i18n.t('student.missingQuizzes', { quizzes, count: tests });
  return i18n.t('student.completeForCertificate');
}

/** Lo que impide terminar un curso: lo que falta y las unidades que abren más adelante. */
export function pendingLines(i18n: I18nService, cert: CertificateStatus | null | undefined, units: Unit[], timeZone: string): string[] {
  if (!cert || cert.eligible) return [];
  const opening = [...units].sort((a, b) => a.order - b.order)
    .filter(u => u.locked && (u.availableOn || u.availableAt))
    .map(u => i18n.t('student.unitOpens', { title: u.title, date: formatUnlockDate(u.availableOn || u.availableAt!, i18n.intlLocale(), timeZone) }));
  const missing = cert.missing.stories || cert.missing.quizzes ? [missingForCertificate(i18n, cert)] : [];
  return [...missing, ...opening];
}
