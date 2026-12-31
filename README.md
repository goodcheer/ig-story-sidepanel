# IG Story Side Panel (Chrome MV3 Extension · v2.3.0)

`<iframe>`으로 인스타그램을 억지로 띄우지 않고, **실제 Chrome 탭의 인증된 인스타그램 세션**에 모바일 모드와 화면 회전(Portrait) 우회만 적용해 주는 사이드 패널 도우미 확장 프로그램입니다.

## 주요 특징
- **iframe 미사용**: 실제 `https://www.instagram.com` 탭을 그대로 사용하므로 iframe 차단("페이지를 사용할 수 없습니다")이나 서드파티 쿠키 문제가 발생하지 않습니다.
- **인증 정보 미수집**: 로그인 아이디/비밀번호/토큰을 일절 수집하지 않고 브라우저의 기존 로그인 세션을 그대로 활용합니다.
- **기기 회전 검사 통과 ("스토리에 추가하려면 기기를 회전해보세요.")**:
  - 선택한 `instagram.com` 탭에만 `declarativeNetRequest` 세션 규칙으로 모바일 `User-Agent` 적용 (다른 탭 영향 없음).
  - `MAIN` world (`document_start`)에서 `screen.width/height`, `screen.orientation` (`portrait-primary`, `angle: 0`), `window.orientation`, `window.innerWidth`, `window.visualViewport.width`, `matchMedia('(orientation: portrait/landscape)')` 등을 세로 모바일 환경으로 스푸핑.
  - 창이 가로로 넓어(`768px` 이상) 모바일 상단 `+` 메뉴가 숨겨지거나 회전 안내가 뜰 때, 팝업 창으로 떼지 않고 **현재 일반 창을 사이드 패널 너비 + ~460px로 자동 조절**해 사이드 패널을 유지한 채 모바일 헤더(`+ → 스토리`)를 활성화합니다. 완료 후 **창 크기 원래대로** 버튼으로 복구 가능합니다.
- **스토리 캡션(하단 문구) 지원**:
  - 모바일 앱의 '캡션 추가' 기능을 웹에서도 쓸 수 있도록, 인스타그램 스토리 업로드 요청(`configure_to_story`)의 `caption` 필드에 입력한 문구를 자동 주입합니다.
  - 필요 시 **사진 하단에도 문구 직접 합성(Canvas)** 옵션을 켜서 이미지 하단에 깔끔한 캡션 바를 바로 넣어 업로드할 수도 있습니다.
- **연속 스토리 업로드 자동 이동**: 이미 스토리를 1개 이상 올려 스토리 추가 버튼이 숨겨져 있어도, 사이드 패널에서 사진을 올리면 자동으로 모바일 너비로 조정한 뒤 상단 **`+ → 스토리`** 메뉴를 열어 사진을 바로 첨부합니다.

## 설치 및 업데이트 방법
```bash
git clone https://github.com/goodcheer/ig-story-sidepanel.git
```
(이미 클론했다면 `git pull` 실행)

1. Chrome 주소창에 `chrome://extensions` 입력
2. 우측 상단 **개발자 모드** 활성화
3. **압축해제된 확장 프로그램을 로드합니다**에서 `ig-story-sidepanel` 폴더 선택 (업데이트 시 확장 프로그램 카드의 **↻ 새로고침** 클릭)

## 사용 방법
1. 일반 Chrome 탭에서 `https://www.instagram.com` 에 로그인해 둡니다.
2. 툴바의 **IG Story Side Panel** 아이콘을 클릭해 사이드 패널을 엽니다.
3. 사이드 패널에 스토리 사진을 드래그하거나 선택합니다.
   - 현재 탭이 데스크톱 모드라면 자동으로 모바일·회전 우회 모드로 전환 후 새로고침하고 사진을 준비합니다.
4. 자동 첨부가 대기 중이면 왼쪽 인스타그램 화면에서 **내 스토리(+)** 를 눌러 바로 편집·공유합니다.
5. 스토리 업로드가 끝나면 사이드 패널의 **데스크톱 모드로 복귀 (OFF)** 버튼으로 원래 PC 화면으로 돌아갈 수 있습니다.
