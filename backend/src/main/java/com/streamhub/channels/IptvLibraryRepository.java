package com.streamhub.channels;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;

public interface IptvLibraryRepository extends JpaRepository<IptvLibraryEntry, Long> {
    List<IptvLibraryEntry> findAllBySourceIdAndListOrderByUpdatedAtDesc(long sourceId, String list);

    Optional<IptvLibraryEntry> findBySourceIdAndListAndTypeAndItemId(long sourceId, String list, String type, String itemId);
}
