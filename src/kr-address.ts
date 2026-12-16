// Korean street (도로명) and lot (지번) addresses. detect.ts spreads KR_ADDRESS_RULES into RULES.
//
// An earlier rule took any Hangul word ending in 시·군·구 as the district and was removed: everyday
// sentences matched ("혹시 오른쪽으로 2칸": 혹시 + a word ending in 로 + a number) and the vault then
// masked them everywhere. So here:
// - the district is a closed list (every 시·군·구 and 일반구 name), and plain 세종 (the king) is no 시·도;
// - the parts are one space apart, never a tab or a run of spaces: rows of a tab- or space-aligned
//   table (강남구<TAB>역삼동<TAB>1234) are statistics, not addresses;
// - the road or lot word may not be an everyday word (…으로, 바로, 순서로, 활동);
// - what follows the number decides (endCheck): a count, a measure or a range (2칸, 3%, 84㎡,
//   10:30, 3~5, 1,234, 15 억) is no address; the end of the text, a line or a CSV/TSV cell, a quote,
//   closing punctuation or a particle (152에는) is one; another word after a space needs a sign in
//   the address itself: a 동·층·호 after, 번지, a side road (N번길), or a building name with a
//   floor or unit next. A 시·도 in front is no sign (news text starts with 서울 강남구 too).
// - a lot number alone (역삼동 12) is what a count by 동 looks like, so a lot address needs a
//   hyphenated number, 산, 번지, a 호 or a (참고항목), a 시·도 or 읍·면 in front, or 일원·일대 after.
//
// Shape: [시·도] 시·군·구 [일반구] [읍·면] then 도로명 [N번길] 건물번호 or 동·리·N가 [산] 번지,
// then optional 동·층·호 and a (참고항목) naming the 동. 세종 has no 시·군·구: 세종시 [읍·면] + the rest.
// Building names are not taken (any word can be one), except one in a bracket glued to the end of
// an address taken (예시로 77(시험회관), 예시로 7((주)시험상사)): that is remembered as another form
// of the address (buildingForm), so the bracket goes with it; the address alone is still the value.

import type { Rule } from './detect.ts';

const SIDO = [
  '서울특별시', '서울시', '서울', '부산광역시', '부산시', '부산', '대구광역시', '대구시', '대구',
  '인천광역시', '인천시', '인천', '광주광역시', '광주', '대전광역시', '대전시', '대전',
  '울산광역시', '울산시', '울산', '경기도', '경기', '강원특별자치도', '강원도', '강원',
  '충청북도', '충북', '충청남도', '충남', '전북특별자치도', '전라북도', '전북', '전라남도', '전남',
  '경상북도', '경북', '경상남도', '경남', '제주특별자치도', '제주도', '제주',
  // 광주광역시 and 전라남도 merged on 2026-07-01 (전남광주통합특별시 설치를 위한 특별법 제7조①: the
  // name, its short form 광주특별시; news writes 전남광주시). Their 시·군·구 kept their names (제9조).
  // The old names stay: addresses written before go on being used.
  '전남광주통합특별시', '광주특별시', '전남광주시',
];
const SEJONG = ['세종특별자치시', '세종시'];

// 시·군·구 and 일반구 (2026). Repeated names (중구, 고성군) once. Includes districts that were
// renamed or split recently, so both old and new addresses match (인천 제물포구·영종구·검단구,
// 화성시 일반구, 부천시 일반구, 대구 군위군). Fix this list when districts change.
const SIGUNGU = [
  // 서울
  '종로구', '중구', '용산구', '성동구', '광진구', '동대문구', '중랑구', '성북구', '강북구', '도봉구', '노원구', '은평구',
  '서대문구', '마포구', '양천구', '강서구', '구로구', '금천구', '영등포구', '동작구', '관악구', '서초구', '강남구', '송파구', '강동구',
  // 부산
  '서구', '동구', '영도구', '부산진구', '동래구', '남구', '북구', '해운대구', '사하구', '금정구', '연제구', '수영구', '사상구', '기장군',
  // 대구
  '수성구', '달서구', '달성군', '군위군',
  // 인천
  '미추홀구', '연수구', '남동구', '부평구', '계양구', '강화군', '옹진군', '제물포구', '영종구', '검단구',
  // 광주·대전·울산
  '광산구', '유성구', '대덕구', '울주군',
  // 경기
  '수원시', '장안구', '권선구', '팔달구', '영통구', '성남시', '수정구', '중원구', '분당구', '의정부시', '안양시', '만안구', '동안구',
  '부천시', '원미구', '소사구', '오정구', '광명시', '평택시', '동두천시', '안산시', '상록구', '단원구', '고양시', '덕양구', '일산동구',
  '일산서구', '과천시', '구리시', '남양주시', '오산시', '시흥시', '군포시', '의왕시', '하남시', '용인시', '처인구', '기흥구', '수지구',
  '파주시', '이천시', '안성시', '김포시', '화성시', '만세구', '효행구', '병점구', '동탄구', '광주시', '양주시', '포천시', '여주시',
  '연천군', '가평군', '양평군',
  // 강원
  '춘천시', '원주시', '강릉시', '동해시', '태백시', '속초시', '삼척시', '홍천군', '횡성군', '영월군', '평창군', '정선군', '철원군',
  '화천군', '양구군', '인제군', '고성군', '양양군',
  // 충북
  '청주시', '상당구', '서원구', '흥덕구', '청원구', '충주시', '제천시', '보은군', '옥천군', '영동군', '증평군', '진천군', '괴산군',
  '음성군', '단양군',
  // 충남
  '천안시', '동남구', '서북구', '공주시', '보령시', '아산시', '서산시', '논산시', '계룡시', '당진시', '금산군', '부여군', '서천군',
  '청양군', '홍성군', '예산군', '태안군',
  // 전북
  '전주시', '완산구', '덕진구', '군산시', '익산시', '정읍시', '남원시', '김제시', '완주군', '진안군', '무주군', '장수군', '임실군',
  '순창군', '고창군', '부안군',
  // 전남
  '목포시', '여수시', '순천시', '나주시', '광양시', '담양군', '곡성군', '구례군', '고흥군', '보성군', '화순군', '장흥군', '강진군',
  '해남군', '영암군', '무안군', '함평군', '영광군', '장성군', '완도군', '진도군', '신안군',
  // 경북
  '포항시', '경주시', '김천시', '안동시', '구미시', '영주시', '영천시', '상주시', '문경시', '경산시', '의성군', '청송군', '영양군',
  '영덕군', '청도군', '고령군', '성주군', '칠곡군', '예천군', '봉화군', '울진군', '울릉군',
  // 경남
  '창원시', '의창구', '성산구', '마산합포구', '마산회원구', '진해구', '진주시', '통영시', '사천시', '김해시', '밀양시', '거제시',
  '양산시', '의령군', '함안군', '창녕군', '남해군', '하동군', '산청군', '함양군', '거창군', '합천군',
  // 제주
  '제주시', '서귀포시',
];

const alt = (names: string[]) => [...new Set(names)].sort((a, b) => b.length - a.length).join('|');

// One space between parts (or none where people glue them: 서울시강남구, 예시로152). Never a run:
// each optional part below starts with its own single space, so a run of spaces cannot be split
// between two repeats (quadratic on long runs).
const EUPMYEON = (name: string) => `(?<${name}> [가-힣]{1,5}[읍면])?`;
// Road: a word ending in 로 or 길 (lazy, so 세종대로 is 세종대 + 로), an optional side road
// (테헤란로7길, 중앙로 12번길, 중앙로12가길, 중앙로12번안길, 중앙로12번가길: one letter between 번
// and 길, as road names in K-PII-Bench have), then the building number. 중앙로 3번째길 5 is taken too.
const ROAD = String.raw`(?<road>[가-힣A-Za-z0-9]{1,12}?(?:로|길))(?<side> ?\d{1,4}(?:번?[가-힣])?길)? ?(?:지하 ?)?(?<num>\d{1,5}(?:-\d{1,5})?)(?![\d-])(?<rbunji>번지)?`;
// Lot: a 동 or 리 starting with a letter, or a numbered 가 (을지로3가), then the lot number (산 for
// mountain lots).
const LOT = String.raw`(?<lot>[가-힣]{1,6} ?\d{1,2}가|[가-힣][가-힣0-9]{0,7}(?:동|리)) (?<san>산 ?)?(?<lotnum>\d{1,5}(?:-\d{1,5})?)(?![\d-])(?<bunji>번지)?`;
// After the number: 동, 층, 호 (each optional, in that order, each after ", " or " ") and a
// (참고항목) that names a 동 or 리 first, so a (2024년 기준) after an address is not swallowed.
const PART = '(?:, ?| )';
const DETAIL = String.raw`(?<tail>(?:${PART}(?:제?\d{1,4}|[A-Za-z])동)?(?:${PART}(?:지하 ?|B)?\d{1,3}층(?!짜리|수| ?이상| ?이하))?(?:${PART}(?:제|B)?\d{1,5}호(?!선|점|기|차))?(?: ?\([가-힣][가-힣0-9]{0,9}(?:동|리|가)(?:,[^()\n]{0,30})?\))?)`;

const KR_ADDRESS = new RegExp(
  `(?:(?<sido>(?:${alt(SIDO)}) ?)?(?:${alt(SIGUNGU)})(?: ?(?:${alt(SIGUNGU)}))?${EUPMYEON('eup')}|(?<sejong>${alt(SEJONG)})${EUPMYEON('sjeup')})` +
    ` (?:${LOT}|${ROAD})${DETAIL}`,
  'g',
);

// Everyday words that end like a road and could follow a district name. Adverbs end in 로 too
// (바로 3분, 따로 2개), and so do nouns + 로 (순서로, 비율로); …으로, …별로 and …째로 are always endings.
const NOT_ROAD = new Set([
  '도로', '경로', '통로', '진로', '철로', '선로', '항로', '수로', '활로', '퇴로', '대로', '하로', '이로', '그로', '저로', '고로',
  '따로', '새로', '서로', '별로', '주로', '바로', '실제로', '대체로', '정말로', '그대로', '제대로', '멋대로', '마음대로', '스스로',
  '날로', '절로', '홀로', '억지로', '저절로', '차례로', '순서대로', '임의로', '함부로', '최대로', '최소로', '무료로', '유료로',
  '예정대로', '계획대로', '위로', '뒤로', '아래로', '이하로', '이후로', '사회로', '비율로', '순위로', '순서로', '거래로', '시대로', '세계로', '위주로', '전체로', '원래로',
  '단위로', '정도로', '형태로', '결과로', '이유로', '차례로', '의도로', '이대로', '그다음으로',
  '출근길', '퇴근길', '지름길', '골목길', '산책길', '등굣길', '하굣길', '귀갓길', '귀성길', '가는길', '오는길', '이길', '그길', '저길',
  '첫길', '밤길', '빗길', '눈길', '꽃길', '뱃길',
]);
// Everyday words that end in 동 or 리. Not the ones that are also 법정동 names (연동, 본동, 파동,
// 변동, 이동...): those addresses are real, and the end check keeps the sentences out.
const NOT_LOT = new Set([
  '활동', '운동', '행동', '자동', '작동', '가동', '노동', '감동', '충동', '출동', '소동', '수동', '구동', '발동', '기동', '냉동',
  '난동', '폭동', '선동', '책동', '준동', '약동', '율동', '부동', '협동', '합동', '태동', '거동', '병동', '별동', '각동', '분동',
  '거리', '자리', '머리', '처리', '관리', '정리', '원리', '논리', '요리', '무리', '심리', '권리', '진리', '의리', '승리', '편리',
  '총리', '이리', '그리', '저리', '소리', '우리', '다리', '부리', '꼬리', '고리',
]);

// Everyday words that end in 면 and could stand where a 읍·면 goes (서구 측면 유리 2). Not real 면
// names (서면, 북면, 남면, 동면, 내면, 외면).
const NOT_EUP = new Set([
  '전면', '측면', '화면', '이면', '장면', '국면', '방면', '단면', '지면', '체면', '표면', '반면', '정면', '평면', '일면', '양면',
  '당면', '대면', '직면', '앞면', '뒷면', '옆면', '윗면', '밑면', '겉면', '안면', '라면', '냉면', '면면', '전후면', '하면', '되면',
]);
// Everyday words in brackets that end like a 동·리·가 name: (증가) in a table of changes.
const NOT_REFERENCE = /\((?:증가|추가|평가|인가|대가|단가|시가|원가|정가|활동|운동|미정리|정리|처리|관리|[가-힣]*(?:처리|관리|정리))[,)]/;
// (변동) and (이동) are real 동 names too (see NOT_LOT): after a road address they name its 동
// (K-PII-Bench), after a lot number they may be a table's column of changes (역삼동 12-3(변동)).
const NOT_REFERENCE_LOT = /\((?:변동|이동)[,)]/;

// A particle or copula right after the number ends the word (테헤란로 1에는, 152입니다).
const PARTICLE = /^(?:에서|에|으로|로|은|는|인데|이다|이며|이고|이라|이었|이에요|예요|이요|입니다|입니까|였|이랑|랑|이|가|을|를|의|과|와|도|까지|부터|번지|쯤)/;
// A copula as its own word after the number (예시로 152 입니다).
const COPULA = /^(?:입니다|입니까|이다|이고|이며|에|에서|으로|로)(?![가-힣])/;
// Words (after a space or attached) that mean the number was a count, a rank or a bound, not a
// building number. Checked before PARTICLE: 152가구 is no 152 + 가.
const UNIT = /^(?:곳|개|건|명|년|월|일|주|시간|분|초|단지|위|등|팀|블록|정도|번째|번|차|회|배|살|세|평|층?수|가구|세대|채|동안|이상|이하|이내|미만|초과|가량|내외|안팎|만|천|억|조|km|m|kg|%)(?:에서|에|째|씩|간|이|가|은|는|을|를|의|도|만)?(?![가-힣A-Za-z])/;

const BUILDING = /^[가-힣A-Za-z0-9]{1,20}(?: [가-힣A-Za-z0-9]{1,10})? (?:(?:지하 ?|B)?\d{1,3}층(?!짜리|수| ?이상| ?이하)|(?:\d{1,4}동 ?)?(?:B)?\d{1,5}호(?!선|점|기|차))/;

// Words that follow a place, never a count: 293-5 일원에, 다동 130 일대 (notices and news).
const AREA = /^(?:일원|일대|소재지?)(?![가-힣])|^(?:일원|일대)(?:에서|에|의|로|을|를|는|은)(?![가-힣])/;
/** The text right after the building or lot number (before any 동·층·호), without a leading ", " or " ". */
const afterNumber = (m: RegExpExecArray) => m.input.slice(m.index + m[0].length - (m.groups?.tail?.length ?? 0)).replace(/^,? ?/, '').slice(0, 12);

/**
 * Whether the address ends here, with the basis (detect.ts Basis): keyword when words after the
 * match let it pass (a bracket after it: a glued one read for a name, a spaced one beside a strong
 * shape; 일원·일대·소재; a building and unit after it), shape at a boundary (punctuation, a particle,
 * a separator) or by the value itself (a detail, 번지, a side road).
 */
function endCheck(m: RegExpExecArray): false | 'shape' | 'keyword' {
  const g = m.groups ?? {};
  const input = m.input;
  // Just past the building or lot number: where the detail starts (or the match ends).
  const at = m.index + m[0].length - (g.tail?.length ?? 0);
  const next = input.slice(at, at + 20).replace(/^&(?:nbsp|#160|#xa0);/i, ' ').slice(0, 12);
  const c = next[0];
  // The (참고항목) glued to the number: 예시로 152(역삼동).
  // With a detail (tail), the bracket is in the value: by its shape. Else the words in it after the match.
  if (c === '(') return /^\((?:\[\[)?[가-힣]|^\(\d{1,2}가[ )]|^\(\(주\)[가-힣]/.test(next) && (g.tail ? 'shape' : 'keyword'); // 152(역삼동), 152([[어은동]]), 263(3가 100번지), 7((주)시험상사); not 3(4%), 3(2)
  if (/^&(?:lt|gt|quot|apos|amp|#3[49]|#4[01]|#6[02]|#x2[2789]|#x3[ce]);/i.test(next)) return 'shape'; // &lt;br, &#41;
  // A numbered 가 after a road and a one-digit number is a place name, not an address: 을지로 3가(역)
  // (종로·을지로·충무로 have 1가 to 7가). 예시로 15가 맞나요 is a particle.
  if (/^\d$/.test(g.num ?? g.lotnum ?? '') && /^가(?:역|동)?(?![가-힣])/.test(next)) return false;
  // The end of the text or a line (also a JSON \n), a CSV or TSV cell (152,홍길동 but not 1,234), a
  // quote, a bracket or tag, closing punctuation, a sentence end (not a date: 2024. 3. 5.).
  if (c === undefined || /^(?:[\n\r\t"'`)\]}>;?!…。<]|\\[nrt]|[:|](?! ?\d))/.test(next) || /^\.(?!\d| ?\d)/.test(next)) return 'shape';
  if (/^,(?![ \d])/.test(next) && !g.tail) return 'shape'; // a CSV cell; ,4 or ,123 is a list or a number
  if (UNIT.test(next)) return false; // a count or a measure: 152가구, 3km, 3이상
  // A range or an operation on the number: 3에서 5억, 3부터 5까지, 3 으로 나눈 4.
  if (/^ ?(?:에서|부터|으로|로|에) ?\d/.test(next) || /^ ?부터/.test(next)) return false;
  if (PARTICLE.test(next)) return 'shape';
  if (c !== ' ' && c !== ',') return false; // %, ㎡, :, /, ~, a decimal, another letter
  if (/^, ?\d/.test(next) && !g.tail) return false; // 1,234 or a list of numbers: 개포동 1, 2단지
  const word = next.replace(/^,? */, '');
  // A separator between fields on a card or a footer: 152 / 010-…, 152 · 대표.
  if (word === '' || /^(?:[\n\r"'`)\]}>;]|\|(?! ?\d)|[/·•|] (?!\d{1,3}(?![\d-])))/.test(word)) return 'shape'; // not a ratio: 3 / 4
  if (UNIT.test(word)) return false;
  // A remark in brackets after a space: (조계종), (삼성증권빌딩 7F). Not after a bare count (역삼동 12 (전년 대비)).
  if (word[0] === '(' && strongShape(g)) return g.tail ? 'shape' : 'keyword';
  if (COPULA.test(word)) return 'shape';
  if (AREA.test(word)) return 'keyword';
  // Another word: only with a sign in the address itself (a 시·도 in front is no sign: news text
  // starts with 서울 강남구 too). A 동·층·호, 번지, a side road, or a building name (one or two
  // words) with a floor or a unit next (시험타워 1201호, 시험아파트 101동 1201호; not 2호선).
  if (g.tail || g.bunji || g.rbunji || g.side) return 'shape';
  return BUILDING.test(input.slice(at, at + 48).replace(/^,? */, '')) && 'keyword';
}

// A lot number alone (역삼동 12) is what a count by 동 looks like too (lists, tables printed one row
// per line); a lot address is taken when it shows it is one: a hyphenated number, 산 or 번지, a 호,
// or a (참고항목).
function lotLooksLikeOne(g: Record<string, string | undefined>): boolean {
  if (g.lotnum?.includes('-') || g.san || g.bunji || /호|\(/.test(g.tail ?? '')) return true;
  // A full chain names a place, not a count: a 시·도 or a 읍·면 in front (경상북도 상주시 지천동 713,
  // 가평군 조종면 운악리 163). A 리 alone is no sign: any word ends in 리 (데이터처리, 마리).
  return Boolean(g.sido || g.sejong || g.eup || g.sjeup);
}

/** The address itself shows it is one: a 시·도, a 읍·면, a hyphenated or 산 lot, 번지, a side road, a 동·층·호. */
function strongShape(g: Record<string, string | undefined>): boolean {
  return Boolean(g.sido || g.sejong || g.eup || g.sjeup || g.lotnum?.includes('-') || g.san || g.bunji || g.rbunji || g.side || g.tail);
}

/** Whether it is an address, with the basis: keyword when words outside it let it pass (endCheck, 일원 after a lot number). */
function addressCheck(_v: string, m: RegExpExecArray): false | 'shape' | 'keyword' {
  const g = m.groups ?? {};
  if (g.road !== undefined && (NOT_ROAD.has(g.road) || /(?:으|별|째)로$/.test(g.road) || /^\d+(?:위|배|등|차|번|개)로$/.test(g.road))) return false;
  const eup = (g.eup ?? g.sjeup)?.trim();
  if (eup !== undefined && NOT_EUP.has(eup)) return false;
  if (g.tail && (NOT_REFERENCE.test(g.tail) || (g.lot !== undefined && NOT_REFERENCE_LOT.test(g.tail)))) return false;
  let area = false;
  if (g.lot !== undefined && (NOT_LOT.has(g.lot) || !(lotLooksLikeOne(g) || (area = AREA.test(afterNumber(m)))))) return false;
  const end = endCheck(m);
  if (!end || /[가-힣]$/.test(m.input.slice(Math.max(0, m.index - 1), m.index))) return false;
  return area ? 'keyword' : end;
}

// A bracket glued to the end of an address, starting with a letter or (주) and with no bracket
// inside: a building or company name (시험회관, (주)시험상사), sometimes a note (현위치). Not one
// starting with a digit (3(4%), 1950년), or after a space (a remark: (조계종)).
const BUILDING_BRACKET = /^\((?:\(주\))?[가-힣][^()\n]{0,30}\)/;

/** The address with the bracket glued after it, as another form, unless it already ends in one (152(역삼동)). */
function buildingForm(value: string, m: RegExpExecArray): string[] {
  if (value.endsWith(')')) return [];
  const end = m.index + m[0].length;
  const b = BUILDING_BRACKET.exec(m.input.slice(end, end + 40));
  return b ? [value + b[0]] : [];
}

const GLUED_BRACKET = /\((?:\(주\))?[가-힣][^()\n]{0,30}\)$/;

/** The address a remembered value ending in a glued bracket may be the form of (buildingForm), or undefined. */
export function bracketBase(value: string): string | undefined {
  const b = GLUED_BRACKET.exec(value);
  return b && b.index > 0 ? value.slice(0, b.index) : undefined;
}

export const KR_ADDRESS_RULES: Rule[] = [
  // A district name and a space before something: one scan skips the rule for most text.
  // basis unused: the check returns the basis of each match.
  { kind: 'ADDRESS', basis: 'shape', re: KR_ADDRESS, check: addressCheck, gate: /[시군구면읍] [가-힣A-Za-z0-9]/, also: buildingForm },
];
