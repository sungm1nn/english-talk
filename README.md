# 영어 회화 연습 (PWA)

듣고 따라 말하며 상황별 영어 회화 문장을 익히는 가벼운 웹앱. 안드로이드 Chrome에서 열고 **홈 화면에 추가**하면 앱처럼 쓸 수 있어요.

- 듣기: Web Speech API `speechSynthesis` (속도·목소리 설정)
- 말하기: `webkitSpeechRecognition`으로 따라 말한 문장을 목표 문장과 비교해 일치율(%)과 틀린 단어 표시
- 복습: 간격 반복(Leitner 방식). "헷갈려요"는 바로 복습 목록에, "알아요"는 3일·7일·16일… 뒤에 다시
- 오프라인: 서비스 워커 + localStorage

## 콘텐츠 추가·수정 (코드 수정 없이)

`packs/` 폴더가 콘텐츠예요.

1. 새 상황은 `packs/<id>.json`을 추가하고 `packs/index.json`의 `packs` 배열에 항목을 넣어요.
2. 기존 상황을 고쳤으면 `index.json`에서 그 상황의 `version`을 1 올려요.
3. 앱을 다시 열면 바뀐 상황만 자동으로 받아와요. 학습 기록은 카드 `id`로 저장되므로 기존 카드의 `id`는 바꾸지 마세요.

카드 형식:

```json
{ "id": "cafe-001", "en": "To go, please.", "ko": "가져갈게요.",
  "words": [{ "w": "to go", "m": "포장" }], "tag": "cafe", "level": 1 }
```

앱 코드(app.js, style.css 등)를 바꿨을 때는 `sw.js`의 `CACHE` 이름을 올려야 휴대폰에 새 버전이 반영돼요.
