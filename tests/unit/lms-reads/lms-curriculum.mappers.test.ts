import { mapCourses, mapCurriculum, mapText } from '../../../src/modules/lms-reads/lms-reads.mappers';
import { LmsReadsService } from '../../../src/modules/lms-reads/lms-reads.service';
import { FAKE_CURRICULUM } from '../../helpers/fake-lms-reads';

/* Dynamic LMS, wave 9: GET /tenant/v1/courses/{course_code}/curriculum and the courses of the catalogue. */
const settings = {
  enabled: true,
  baseUrl: 'https://lms.example.test',
  apiKey: 'unit-test-tenant-key-0123456789',
  timeoutMs: 1000,
  cacheSeconds: 30,
};

describe('mapCurriculum', () => {
  it('maps every part of the contract', () => {
    const c = mapCurriculum(FAKE_CURRICULUM, 'SYN-COURSE');
    expect(c).toMatchObject({ courseCode: 'SYN-COURSE', versionNo: 4, languages: ['en', 'mr'], title: { text: 'Synthetic Course' } });
    expect(c.title?.languages).toEqual({ en: 'Synthetic Course', mr: 'कृत्रिम अभ्यासक्रम' });
    expect(c.modules[0]).toEqual({
      moduleNo: 1,
      trackCode: null,
      title: { text: 'Foundation', languages: { en: 'Foundation' } },
      mandatory: true,
      hours: { core: 60, trainingMin: 10, trainingMax: 20 },
      units: [
        {
          code: 'U-1',
          title: { text: 'First unit', languages: { en: 'First unit' } },
          lessons: [{ title: { text: 'Welcome', languages: {} }, type: 'VIDEO', required: true }],
        },
      ],
      training: [
        { code: 'OJT-1', title: { text: 'Shop visit', languages: { en: 'Shop visit' } }, kind: 'ON_THE_JOB', hoursMin: 5, hoursMax: null },
      ],
      assessments: [{ title: { text: 'Unit test', languages: { en: 'Unit test' } }, type: 'FORMAL' }],
      gates: [{ no: 1, title: { text: 'Ready', languages: { en: 'Ready' } } }],
    });
  });

  it.each([[undefined], [null], ['text'], [[]], [{}], [{ modules: 'none', languages: 7 }]])(
    'an answer of %j has no modules and the code asked for',
    (raw) => {
      expect(mapCurriculum(raw, 'ASKED')).toEqual({
        courseCode: 'ASKED',
        entityCode: null,
        title: null,
        languages: [],
        versionNo: null,
        publishedAt: null,
        modules: [],
      });
    },
  );

  it('a module, unit or item with absent or wrong members stays readable', () => {
    const c = mapCurriculum(
      { modules: [{}, null, { units: [null, { lessons: [{}] }], training: {}, assessments: [{}], gates: ['x'] }] },
      'C',
    );
    expect(c.modules).toHaveLength(3);
    expect(c.modules[0]).toMatchObject({ moduleNo: null, mandatory: null, units: [], training: [], assessments: [], gates: [] });
    expect(c.modules[2].units[1].lessons).toEqual([{ title: null, type: null, required: null }]);
    expect(c.modules[2].gates).toEqual([{ no: null, title: null }]);
  });
});

describe('mapText', () => {
  it('reads plain text, languages, and nothing', () => {
    expect(mapText('Plain')).toEqual({ text: 'Plain', languages: {} });
    expect(mapText({ mr: 'मराठी' })).toEqual({ text: 'मराठी', languages: { mr: 'मराठी' } });
    expect(mapText({ mr: 'मराठी', en: 'English', hi: 3, fr: ' ' })).toEqual({ text: 'English', languages: { mr: 'मराठी', en: 'English' } });
    for (const v of ['', '  ', {}, null, undefined, 5]) expect(mapText(v)).toBeNull();
  });
});

describe('mapCourses', () => {
  it('keeps the courses with their entity, and nothing of batches and trainers', () => {
    const r = mapCourses({
      entities: [{ lms_entity_id: 'e-1', entity_code: 'SBX-02' }],
      courses: [
        { course_code: 'A', lms_entity_id: 'e-1', status: 'PUBLISHED' },
        { course_code: 'B', lms_entity_id: 'e-9', status: 'PUBLISHED' },
      ],
      trainers: [{ display_name: 'Someone' }],
      page: 1,
      page_size: 50,
      courses_total: 2,
    });
    expect(r).toEqual({
      items: [
        { code: 'A', entityCode: 'SBX-02', status: 'PUBLISHED' },
        { code: 'B', entityCode: null, status: 'PUBLISHED' },
      ],
      page: 1,
      pageSize: 50,
      total: 2,
    });
    expect(mapCourses(null)).toEqual({ items: [], page: 1, pageSize: 1, total: 0 });
  });
});

describe('the reads', () => {
  const service = (handler: (url: URL) => unknown) => {
    const urls: string[] = [];
    const svc = new LmsReadsService(() => settings, (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(handler(new URL(url))), { status: 200 });
    }) as unknown as typeof fetch);
    return { svc, urls };
  };

  it('asks for a course by its code, encoded', async () => {
    const { svc, urls } = service(() => ({}));
    await svc.curriculum('A.B:1');
    expect(urls).toEqual(['https://lms.example.test/tenant/v1/courses/A.B%3A1/curriculum']);
  });

  it('reads every page of the tracks, once per cache time', async () => {
    const total = 450;
    const { svc, urls } = service((url) => {
      const page = Number(url.searchParams.get('page'));
      const size = Number(url.searchParams.get('page_size'));
      const from = (page - 1) * size;
      const items = Array.from({ length: Math.min(size, total - from) }, (_, i) => ({ track_code: `TR-${from + i}`, status: 'ACTIVE' }));
      return { items, page, page_size: size, total };
    });
    expect((await svc.allTracks()).rows).toHaveLength(total);
    await svc.allTracks();
    expect(urls).toHaveLength(3);
  });

  it('refuses a list longer than it may read, rather than use part of it', async () => {
    const { svc, urls } = service((url) => ({ items: [], page: Number(url.searchParams.get('page')), page_size: 200, total: 1_000_000 }));
    await expect(svc.allTracks()).rejects.toMatchObject({ statusCode: 503, code: 'LMS_BAD_ANSWER' });
    expect(urls).toHaveLength(10);
  });

  it('its cache version changes on a cleared cache and on changed settings only', () => {
    let s = settings;
    const svc = new LmsReadsService(() => s);
    const v = svc.cacheVersion();
    expect(svc.cacheVersion()).toBe(v);
    svc.clearCache();
    expect(svc.cacheVersion()).not.toBe(v);
    const w = svc.cacheVersion();
    s = { ...settings, enabled: false };
    expect(svc.cacheVersion()).not.toBe(w);
  });
});
