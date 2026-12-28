## MODIFIED Requirements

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
