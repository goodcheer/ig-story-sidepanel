# IG Story Side Panel

PC 브라우저(크롬 · 네이버 웨일 · 엣지)에서 **"기기를 회전해보세요"** 안내에 막히지 않고 인스타그램 스토리를 바로 업로드할 수 있는 확장 프로그램입니다.

- 별도 로그인이나 비밀번호 입력 없이, **브라우저에 이미 로그인된 인스타그램 계정**을 그대로 사용합니다.
- 메인 창 옆 사이드 패널에서 사진을 고르거나 붙여넣기(`⌘V` / `Ctrl+V`)하면, 전용 모바일 세로 창에 사진이 자동으로 첨부됩니다.

![IG Story Side Panel 사용 흐름](docs/workflow-overview.jpg)

---

## 설치 방법 (약 1분 · 코딩 필요 없음)

### 1단계. 파일 내려받고 압축 풀기
1. 이 페이지 오른쪽 위의 초록색 **`<> Code`** 버튼을 누른 뒤 **`Download ZIP`**을 클릭합니다.
2. 다운로드된 **`ig-story-sidepanel-main.zip`** 파일의 압축을 풉니다.
   - **Mac**: 파일을 더블클릭하면 자동으로 풀립니다.
   - **Windows**: 파일에 마우스 오른쪽 버튼 클릭 → **`모두 압축 풀기`** 클릭
3. 압축이 풀린 폴더는 나중에 삭제하면 확장 프로그램이 꺼지므로, **`문서`** 등 지우지 않을 폴더로 옮겨 두세요.

### 2단계. 브라우저에 추가하기
사용 중인 브라우저의 **주소창**에 아래 주소를 입력하고 엔터를 누릅니다.

- **네이버 웨일**: `whale://extensions`
- **크롬 (Chrome)**: `chrome://extensions`
- **엣지 (Edge)**: `edge://extensions`

그다음 순서대로 진행하세요.
1. 화면 오른쪽 위의 **`개발자 모드`** 스위치를 켭니다.
2. 왼쪽 위에 나타나는 **`압축해제된 확장 프로그램을 로드합니다`** 버튼을 누릅니다.
3. 1단계에서 압축을 푼 **`ig-story-sidepanel-main`** 폴더를 선택합니다.
   - ⚠️ 폴더 안에 **`manifest.json`** 파일이 바로 들어 있는 폴더를 선택해 주세요. (폴더가 두 겹으로 풀렸다면 안쪽 폴더를 선택하면 됩니다.)
4. *(추천)* 브라우저 오른쪽 위 퍼즐 모양 아이콘(🧩)을 눌러 **IG Story Side Panel** 옆의 **고정(📌)** 버튼을 누르면 언제든 한 번에 열 수 있습니다.

![브라우저 확장 프로그램 설치 화면](docs/install-extensions.png)

---

## 사용 방법

1. 브라우저에서 [instagram.com](https://www.instagram.com/)에 로그인되어 있는지 확인합니다.
2. 브라우저 오른쪽 위의 **IG Story** 아이콘을 눌러 사이드 패널을 엽니다.
3. 사이드 패널에 올릴 사진을 넣습니다. (3가지 방법 중 편한 것 사용)
   - **`+ 사진 추가`** 영역 클릭해서 사진 선택
   - 컴퓨터의 사진 파일을 그대로 끌어다 놓기(드래그)
   - 복사한 이미지나 스크린샷을 사이드 패널에서 바로 붙여넣기 (**Mac `⌘+V`** / **Windows `Ctrl+V`**)
4. 전용 **모바일 세로 창**이 자동으로 열리고 스토리 화면에 사진이 첨부됩니다.
5. 모바일 창에서 **`내 스토리에 추가`**를 누르면 업로드 완료!
   - 2번째·3번째 스토리도 사이드 패널에 다음 사진을 넣기만 하면 연속으로 올릴 수 있습니다.

![사이드 패널 사진 선택 및 첨부 화면](docs/sidepanel-states.jpg)

---

## 자주 묻는 질문

**Q. 인스타그램 아이디나 비밀번호를 입력해야 하나요?**  
아니요. 이 확장 프로그램은 계정 정보·비밀번호·쿠키를 전혀 수집하거나 외부로 전송하지 않습니다. 브라우저에 이미 로그인된 인스타그램 화면을 모바일 크기로 띄워 사진만 첨부해 줍니다.

**Q. 인스타그램 계정 이용 약관이나 제재 위험은 없나요?**  
이 확장 프로그램은 비공식 API를 호출하거나 네트워크 요청(`fetch`/`XHR`)을 가로채지 않으며, 브라우저 개발자도구의 모바일 화면 전환 기능과 동일한 방식으로 **모바일 크기 창을 띄워 사진 첨부만 도와줍니다**. 최종 업로드(`내 스토리에 추가`) 역시 사용자가 직접 클릭합니다. 다만 인스타그램의 웹 정책이나 화면 구조가 변경되면 일부 동작이 달라질 수 있습니다.

**Q. 사진 첨부가 자동으로 안 되고 "준비 완료"라고 뜰 때는 어떻게 하나요?**  
모바일 창 상단의 **`+` → `스토리`**를 한 번만 눌러 주시면 선택해 둔 사진이 바로 첨부됩니다.

**Q. 나중에 새 버전으로 업데이트하려면 어떻게 하나요?**  
다시 **`<> Code` → `Download ZIP`**으로 내려받아 압축을 푼 뒤, 기존 폴더에 덮어쓰고 확장 프로그램 관리 화면에서 **`↻ 새로고침`** 버튼을 누르면 됩니다.

---

<details>
<summary>개발자용 안내 (Git · 아키텍처 · 테스트)</summary>

### Git으로 설치 및 업데이트
```bash
git clone https://github.com/goodcheer/ig-story-sidepanel.git
# 업데이트
git pull
```

### 아키텍처
| File | World / Role | Responsibility |
|---|---|---|
| `manifest.json` | MV3 config | Permissions (`sidePanel`, `declarativeNetRequestWithHostAccess`, `storage`, `scripting`) and `instagram.com` content scripts. |
| `background.js` | Service Worker (ESM) | Scopes per-tab mobile UA + strips `sec-ch-ua*` via DNR; creates/reuses the `430×880` portrait companion `popup` window. |
| `spoof-main.js` | `MAIN` (`document_start`) | Activates only on flagged mobile tabs; spoofs portrait mobile environment (`navigator`, `screen`, `orientation`, `matchMedia`) and one-shot intercepts `input[type=file].click()`. |
| `content-bridge.js` | `ISOLATED` (`document_idle`) | Locates Story triggers (`+ → 스토리`) and attaches the selected `File` via `DataTransfer`. |
| `sidepanel.html` / `.css` / `.js` | Side Panel UI | Minimal Story photo uploader (click, drag, or `⌘V`/`Ctrl+V` paste; `⌘Enter`/`Ctrl+Enter` attach). |

### 테스트 실행
```bash
npm test            # property-based regression suite (node:test, zero dependencies)
npm run test:bench  # sorted per-test timing breakdown
```

</details>
