# IG Story Side Panel (Chrome MV3 Extension)

브라우저에 이미 로그인된 인스타그램 세션을 그대로 사용하여, 크롬 사이드 패널에서 모바일 UI로 스토리를 업로드할 수 있는 확장 프로그램입니다.

## 주요 특징
- **인증 정보 미수집**: 로그인 아이디/비밀번호나 토큰을 별도로 입력받거나 외부 서버로 전송하지 않고, 크롬의 기존 `instagram.com` 세션 쿠키를 그대로 사용합니다.
- **데스크톱 탭 영향 없음**: `declarativeNetRequest` 세션 규칙을 `tabIds: [-1]`(사이드 패널) 및 전용 세로 팝업 창에만 적용하므로 일반 데스크톱 인스타그램 탭은 그대로 유지됩니다.
- **기기 회전 검사 우회 ("스토리에 추가하려면 기기를 회전해보세요.")**:
  - 사이드 패널 내부 프레임의 가로/세로 비율을 항상 세로형(`width < height`)으로 유지합니다.
  - `MAIN` world (`document_start`)에서 `screen.width/height`, `screen.orientation` (`portrait-primary`, `angle: 0`), `window.orientation`, `matchMedia('(orientation: portrait/landscape)')`, `navigator.maxTouchPoints` 등을 모바일 세로 환경으로 스푸핑합니다.
- **빠른 사진 첨부**: 상단 바에 이미지를 드래그&드롭하거나 선택하면 인스타그램 스토리 파일 입력으로 바로 전달(또는 다음 스토리 버튼 클릭 시 자동 첨부)됩니다.

## 설치 방법 (Chrome / Edge / Brave 등 Chromium 브라우저)
1. 브라우저 주소창에 `chrome://extensions` 입력 후 이동
2. 우측 상단 **개발자 모드(Developer mode)** 활성화
3. **압축해제된 확장 프로그램을 로드합니다(Load unpacked)** 클릭
4. 이 폴더(`ig-story-sidepanel`) 선택

## 사용 방법
1. 일반 탭에서 `https://www.instagram.com` 에 로그인된 상태인지 확인합니다.
2. 툴바의 **IG Story Side Panel** 아이콘을 클릭해 사이드 패널을 엽니다.
3. 사이드 패널에 모바일 인스타그램이 로드되면:
   - 인스타그램 화면의 **내 스토리(+)** 를 직접 눌러 사진을 선택하거나,
   - 상단 **사진 선택 / 드래그** 영역에 사진을 끌어다 놓은 뒤 스토리 편집/공유를 진행합니다.
4. 만약 브라우저의 서드파티 쿠키 차단 정책 등으로 사이드 패널 안에서 로그인 상태가 유지되지 않으면, 상단 우측의 **새 창 ↗** 버튼을 눌러 전용 세로 팝업 창(모바일 세로 모드 동일 적용)으로 바로 업로드할 수 있습니다.
5. 모바일 웹 UI가 기기별로 다르게 보일 경우 상단의 **Android / iPhone** 버튼으로 기기 프로필을 전환해 볼 수 있습니다.
