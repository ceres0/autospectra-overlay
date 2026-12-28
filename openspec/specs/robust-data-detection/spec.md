# robust-data-detection Specification

## Purpose
规定不同文本格式的数据区识别方式，兼容长元数据、仪器键值对和显式时间列名，防止异常样本被当成元数据或导致通道错位。
## Requirements
### Requirement: Data start line detection beyond 5-line sample window

The parser SHALL scan beyond the first five lines. It shall distinguish an explicit time heading from metadata before parsing rows, and reject incomplete samples following the heading. An unheaded file starts at the first delimited candidate sample. ARW V2 continues to use its own format detector.

#### Scenario: No header
- **WHEN** the file starts with numeric samples
- **THEN** row 1 becomes the first sample

#### Scenario: Long metadata and heading
- **WHEN** more than five metadata lines precede a Time heading and numeric rows
- **THEN** the time heading defines channel names and the data rows use their own delimiter

#### Scenario: ARW V2
- **WHEN** the file is identified as ARW V2
- **THEN** the V2 detector and transformer retain their separate dispatch

### Requirement: Quoted metadata line recognition
The system SHALL recognize lines starting with a double-quote character (`"`) as non-data metadata lines. This rule applies only to the generic detection path; ARW V2 files do not contain quoted lines and are identified by the absence of `"` (see `arw-v2-parsing`).

#### Scenario: Quoted metadata line classified as comment
- **WHEN** a line starts with `"` (e.g., `"SampleName"\t"ASD-E-2605127-001 NR"`)
- **THEN** `isCommentLine` returns `true` for that line

#### Scenario: Quoted metadata line excluded from data detection
- **WHEN** `findDataStartLine` encounters a line starting with `"`
- **THEN** the line is skipped and the search continues to the next line

### Requirement: Quote stripping from parsed values
The system SHALL strip surrounding double quotes from metadata keys and values before storing them in the metadata dictionary. V2 metadata values are never quoted and pass through without stripping.

#### Scenario: Quoted value stripped
- **WHEN** a metadata value is `"ASD-E-2605127-001 NR"` (with surrounding quotes)
- **THEN** the stored value is `ASD-E-2605127-001 NR` (without quotes)

#### Scenario: Unquoted value preserved
- **WHEN** a metadata value is already unquoted (e.g., `au`)
- **THEN** the value is stored as-is
