# 가족 관계도 스튜디오 (Han Family Tree)

사람 기준으로 **배우자 추가**, **자녀 추가**, **부모 추가**를 간편하게 할 수 있고, **얼굴 사진 등록**, **사망 처리(회색 · 故)**, **CSV 내보내기/불러오기**를 지원하는 가족 관계도 웹 애플리케이션입니다.

- **라이브 데모 (GitHub Pages)**: https://dyuyeon.github.io/hanfamilytree/

## 주요 기능
- **성별별 그래프 표기**: 남성(파랑 네모), 여성(분홍 동그라미)
- **얼굴 사진 등록**: 업로드한 사진을 정사각형으로 자동 크롭·압축하여 네모(남)/동그라미(여) 안에 맞춤 표시
- **사망 처리**: 사망 체크 시 도형·텍스트 회색 처리, `故` 배지 표시, 사진 흑백 필터 적용
- **CSV Export / Import**: 관계형 자료구조(`id, name, gender, is_deceased, birth_year, death_year, spouse_ids, parent_ids, note, photo_data_url`)로 UTF-8 BOM CSV 내보내기 및 다시 불러오기 지원
- **PNG 이미지 저장**: 현재 가족 관계도 그래프를 고해상도 PNG로 저장

## 로컬 실행
```bash
node server.mjs
```
실행 후 브라우저에서 `http://127.0.0.1:8765` 로 접속하세요.
